import { ensure, login } from './auth';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = $<HTMLFormElement>('f'), msg = $('msg'), btn = $<HTMLButtonElement>('go');
const show = (t: string) => { msg.textContent = t; msg.hidden = !t; };

ensure().then((r) => { if (r === 'ok') location.replace('./'); });

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  btn.disabled = true; show('');
  const err = await login($<HTMLInputElement>('id').value, $<HTMLInputElement>('pw').value);
  btn.disabled = false;
  if (err) show(err); else location.replace('./');
});
