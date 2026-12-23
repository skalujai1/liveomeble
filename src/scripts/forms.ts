// Walidacja i wysyłka formularzy (kontakt, zgłoszenie partnera).
// Błędy przy polach (aria-invalid + aria-describedby) i podsumowanie z linkami do pól.
// Pole-pułapka: wypełnione → udajemy sukces i niczego nie wysyłamy.
// Bez FORM_ENDPOINT: po poprawnej walidacji komunikat wersji demonstracyjnej (nic nie jest wysyłane).
import { LOCALE } from '../i18n/locale.js';
import { normalizePostcode } from '../lib/locator.js';

type Texts = {
  messages: Record<string, string>;
  success: { title: string; text: string };
};

const RX = {
  email: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
  phone: /^\+?[\d\s()-]{9,20}$/,
  url: /^(https?:\/\/)?([^\s.@/]+\.)+[^\s.@/]{2,}(\/\S*)?$/i,
};

function validNip(d: string) {
  if (!/^\d{10}$/.test(d)) return false;
  const w = [6, 5, 7, 2, 3, 4, 5, 6, 7];
  const sum = w.reduce((a, x, i) => a + x * Number(d[i]), 0);
  return sum % 11 === Number(d[9]);
}

/** Czy wpisana wartość pasuje do rodzaju pola. W wersjach językowych (abroad) sklep może być spoza Polski:
 *  wtedy przechodzi też numer VAT i kod pocztowy innego kraju, a 10 cyfr to dalej polski NIP. */
export function isValid(kind: string, v: string, abroad = LOCALE !== 'pl'): boolean {
  if (kind === 'nip') {
    const d = v.replace(/[\s.-]/g, '').replace(/^PL/i, '');
    return validNip(d) || (abroad && !/^\d{10}$/.test(d) && /^(?=.*\d)[A-Z\d]{8,15}$/i.test(d));
  }
  if (kind === 'postcode') return !!normalizePostcode(v) || (abroad && /^(?=.*\d)[A-Z\d][A-Z\d -]{2,9}$/i.test(v));
  return RX[kind as keyof typeof RX].test(v);
}

function setupForm(form: HTMLFormElement) {
  const t: Texts = JSON.parse(form.querySelector('[data-form-texts]')?.textContent || '{}');
  const m = t.messages;
  const summary = form.querySelector<HTMLElement>('[data-form-summary]')!;
  const result = form.querySelector<HTMLElement>('[data-form-result]')!;
  const endpoint = form.dataset.endpoint || '';

  const errorEl = (name: string) => form.querySelector<HTMLElement>(`[data-field="${name}"] .field__error`);
  const setError = (name: string, msg: string | null) => {
    const box = form.querySelector<HTMLElement>(`[data-field="${name}"]`);
    const err = errorEl(name);
    if (err) { err.textContent = msg ?? ''; err.hidden = !msg; }
    box?.querySelectorAll<HTMLElement>('input, select, textarea').forEach(c => {
      if (msg) c.setAttribute('aria-invalid', 'true');
      else c.removeAttribute('aria-invalid');
    });
  };

  const checkField = (box: HTMLElement): string | null => {
    const name = box.dataset.field!;
    const controls = [...box.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea')];
    if (name === 'consent') return (controls[0] as HTMLInputElement).checked ? null : m.consent;
    if (box.tagName === 'FIELDSET') {
      const any = controls.some(c => (c as HTMLInputElement).checked);
      return box.dataset.required && !any ? m.required : null;
    }
    const c = controls[0];
    const v = c.value.trim();
    if (!v) return c.required ? m.required : null;
    const max = Number(c.getAttribute('maxlength'));
    if (max && v.length > max) return m.tooLong.replace('{max}', String(max));
    const kind = c.dataset.validate;
    return kind && !isValid(kind, v) ? m[kind] : null;
  };

  // Błąd znika w trakcie poprawiania pola, nie przy jego opuszczeniu: formularz skróciłby się wtedy w chwili
  // naciśnięcia „Wyślij” i przycisk uciekłby spod palca.
  form.addEventListener('input', e => {
    const c = e.target as Element;
    const box = c.closest<HTMLElement>('[data-field]');
    if (box && c.hasAttribute('aria-invalid')) setError(box.dataset.field!, checkField(box));
  });

  /** Błędy przy polach i podsumowanie z linkami do nich. Zwraca liczbę błędów. */
  const showErrors = (errorOf: (box: HTMLElement) => string | null) => {
    const items: HTMLElement[] = [];
    for (const box of form.querySelectorAll<HTMLElement>('[data-field]')) {
      const msg = errorOf(box);
      setError(box.dataset.field!, msg);
      if (!msg) continue;
      const control = box.querySelector<HTMLElement>('input, select, textarea')!;
      const label = (box.querySelector('.field__label, legend')?.textContent || box.querySelector('label span')?.textContent || '').trim().replace(/\.$/, '');
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = `#${control.id}`;
      a.textContent = `${label}: ${msg}`;
      a.addEventListener('click', ev => { ev.preventDefault(); control.focus(); });
      li.append(a);
      items.push(li);
    }
    summary.querySelector('ul')!.replaceChildren(...items);
    summary.hidden = items.length === 0;
    if (items.length) summary.focus();
    return items.length;
  };

  form.addEventListener('submit', async e => {
    e.preventDefault();
    result.hidden = true;
    if (showErrors(checkField)) return;

    const data = Object.fromEntries(
      [...new FormData(form).entries()].reduce((map, [k, v]) => {
        const prev = map.get(k);
        map.set(k, prev === undefined ? String(v) : ([] as string[]).concat(prev, String(v)));
        return map;
      }, new Map<string, string | string[]>()),
    );
    const email = String(data.email ?? '');
    const showResult = (ok: boolean, text: string, title?: string) => {
      result.classList.toggle('form__result--error', !ok);
      result.replaceChildren();
      if (title) {
        const p = document.createElement('p');
        const s = document.createElement('strong');
        s.textContent = title;
        p.append(s);
        result.append(p);
      }
      const p2 = document.createElement('p');
      p2.textContent = text;
      result.append(p2);
      result.hidden = false;
      result.focus();
    };
    const successText = t.success.text.replace('{email}', email);

    if (data.fax_number) { // pole-pułapka: bot
      form.reset();
      showResult(true, successText, t.success.title);
      return;
    }
    delete data.fax_number;
    if (!endpoint) {
      // Wersja demonstracyjna: dane poprawne, ale nic nie wysyłamy — tytuł nie może mówić „wysłana”.
      showResult(true, m.demo, 'Dane są poprawne (DEMO)');
      return;
    }
    const btn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    const label = btn?.textContent ?? '';
    if (btn) { btn.disabled = true; btn.textContent = m.sending; }
    try {
      const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      if (res.status === 422) {
        const j = await res.json().catch(() => ({}));
        if (showErrors(box => j.errors?.[box.dataset.field!] || null)) return;
        throw new Error('walidacja');
      }
      if (!res.ok) throw new Error(String(res.status));
      form.reset();
      showResult(true, successText, t.success.title);
      document.dispatchEvent(new CustomEvent('liveo:form-sent', { detail: { form: form.dataset.form || form.id } }));
    } catch {
      showResult(false, m.error);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  });
}

export function initForms() {
  document.querySelectorAll<HTMLFormElement>('form[data-form]').forEach(setupForm);
}
