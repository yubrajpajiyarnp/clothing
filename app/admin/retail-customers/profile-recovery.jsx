'use client';

import { useState } from 'react';
import { apiJson } from '@/lib/authed-fetch';
import { recoveryChannels } from '@/lib/customer-profile-settings.js';
import { Field, inputClass, primaryButton, secondaryButton } from '@/components/commerce/catalog-ui';

const settingsUrl = '/api/admin/retail-customers/profile-settings';
const recoveryTypes = { password: 'Forgot password', username: 'Forgot username' };
const emptyForm = { name: '', username: '', phone: '', email: '', verified: false };

export default function ProfileRecovery({ recovery, onSaved }) {
  const [draft, setDraft] = useState(recovery);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setStatus('');
    setError('');
    try {
      const result = await apiJson(settingsUrl, { method: 'PATCH', body: JSON.stringify({ recovery: draft }) });
      setDraft(result.recovery);
      onSaved(result.recovery);
      setStatus('Recovery options saved.');
    } catch (error) {
      setError(error.error || error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="mt-4 border-t pt-4">
      <summary className="cursor-pointer font-semibold">Password and username recovery</summary>
      <form className="mt-3 space-y-3" onSubmit={save}>
        <p>Choose which contact methods customers can use. Staff verify the customer’s identity and send the reset link or username themselves.</p>
        <div className="retail-money-columns">
          {Object.entries(recoveryTypes).map(([kind, label]) => (
            <fieldset key={kind} className="space-y-2" disabled={busy}>
              <legend className="font-semibold">{label}</legend>
              {Object.entries(recoveryChannels).map(([channel, channelLabel]) => (
                <label className="flex items-center gap-2 text-sm" key={channel}>
                  <input type="checkbox" checked={draft[kind].includes(channel)}
                    onChange={event => setDraft({ ...draft, [kind]: event.target.checked
                      ? [...draft[kind], channel]
                      : draft[kind].filter(value => value !== channel) })} />
                  {channelLabel}
                </label>
              ))}
            </fieldset>
          ))}
        </div>
        {(draft.password.includes('email') || draft.username.includes('email')) && (
          <Field label="Recovery support email">
            <input className={inputClass} required type="email" maxLength="160" value={draft.email}
              onChange={event => setDraft({ ...draft, email: event.target.value })} />
          </Field>
        )}
        <button type="submit" className={primaryButton} disabled={busy}>Save recovery options</button>
        {status && <p role="status">{status}</p>}
        {error && <p role="alert" className="retail-money-error">{error}</p>}
      </form>
      {(recovery.password.length > 0 || recovery.username.length > 0) && (
        <PrepareRecovery key={JSON.stringify(recovery)} recovery={recovery} />
      )}
    </details>
  );
}

function PrepareRecovery({ recovery }) {
  const [kind, setKind] = useState(recovery.password.length ? 'password' : 'username');
  const [channel, setChannel] = useState(recovery[kind][0]);
  const [form, setForm] = useState(emptyForm);
  const [output, setOutput] = useState(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  function clearOutput() {
    setOutput(null);
    setError('');
    setStatus('');
    setForm(previous => ({ ...previous, verified: false }));
  }

  function field(name) {
    return {
      value: form[name],
      onChange: event => {
        clearOutput();
        setForm({ ...form, [name]: event.target.value, verified: false });
      },
    };
  }

  async function prepare(event) {
    event.preventDefault();
    clearOutput();
    setBusy(true);
    try {
      const result = await apiJson(settingsUrl + '/recovery', {
        method: 'POST',
        body: JSON.stringify({ kind, channel, name: form.name, username: form.username, phone: form.phone, identity_verified: form.verified }),
      });
      const subject = kind === 'password' ? 'Reset your customer password' : 'Your customer username';
      const text = kind === 'password'
        ? 'Use this one-time link to reset your password within 30 minutes: ' + new URL(result.reset_path, window.location.origin).href
        : 'Your customer username is ' + result.username + '.';
      const encodedText = encodeURIComponent(text);
      const compose = {
        sms: 'sms:' + result.phone + '?body=' + encodedText,
        whatsapp: 'https://wa.me/' + result.phone.slice(1) + '?text=' + encodedText,
        email: 'mailto:' + encodeURIComponent(form.email.trim()) + '?subject=' + encodeURIComponent(subject) + '&body=' + encodedText,
      }[channel];
      setOutput({ text, compose });
    } catch (error) {
      setError(error.error || error.message);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(output.text);
      setStatus('Recovery message copied.');
    } catch {
      setStatus('Select and copy the recovery message below.');
    }
  }

  return (
    <form className="mt-5 space-y-3 border-t pt-4" onSubmit={prepare}>
      <h3 className="font-semibold">Help a customer recover access</h3>
      <fieldset className="space-y-3" disabled={busy}>
        <div className="retail-money-columns">
          <Field label="Recovery type">
            <select className={inputClass} value={kind} onChange={event => {
              clearOutput();
              const next = event.target.value;
              setKind(next);
              setChannel(recovery[next][0]);
            }}>
              {Object.entries(recoveryTypes).filter(([value]) => recovery[value].length).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </Field>
          <Field label="Recovery channel">
            <select className={inputClass} value={channel} onChange={event => { clearOutput(); setChannel(event.target.value); }}>
              {recovery[kind].map(value => <option key={value} value={value}>{recoveryChannels[value]}</option>)}
            </select>
          </Field>
          {kind === 'password'
            ? <Field label="Customer username"><input className={inputClass} required maxLength="100" {...field('username')} /></Field>
            : <Field label="Customer full name"><input className={inputClass} required maxLength="100" {...field('name')} /></Field>}
          <Field label="Customer phone number"><input className={inputClass} required type="tel" maxLength="24" {...field('phone')} /></Field>
          {channel === 'email' && (
            <Field label="Verified customer email"><input className={inputClass} required type="email" maxLength="160" {...field('email')} /></Field>
          )}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.verified} onChange={event => setForm({ ...form, verified: event.target.checked })} />
          I verified the customer’s identity{channel === 'email' ? ' and email address' : ''}
        </label>
        <button type="submit" disabled={!form.verified} className={primaryButton}>
          {kind === 'password' ? 'Create reset link' : 'Find username'}
        </button>
      </fieldset>
      {error && <p role="alert" className="retail-money-error">{error}</p>}
      {output && (
        <div className="space-y-2 rounded-lg border p-3">
          <p className="break-all">{output.text}</p>
          <div className="flex flex-wrap gap-2">
            {output.compose && <a className={secondaryButton} href={output.compose} target={channel === 'whatsapp' ? '_blank' : undefined} rel="noreferrer">Open {recoveryChannels[channel]} draft</a>}
            <button type="button" className={secondaryButton} onClick={copy}>Copy recovery message</button>
          </div>
          {status && <p role="status">{status}</p>}
        </div>
      )}
    </form>
  );
}
