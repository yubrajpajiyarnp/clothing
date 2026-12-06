'use client';
/* eslint-disable @next/next/no-img-element */
import { useEffect,useState } from 'react';
import Link from 'next/link';
import { formatNepalDate } from '@/lib/time-utils.js';
import { addToBag, readBag, writeBag } from '@/lib/store-bag.js';
import SiteHeader from '@/components/storefront/site-header.jsx';
import './storefront.css';
import Catalog from './catalog.jsx';
import Product from './product.jsx';
import { storeFetch } from './store-api.js';
import { websiteThemeProps } from '@/lib/website-themes.js';
import { websiteLayout } from '@/lib/website-layouts.js';
export { Catalog, Product, storeFetch };
const cash=n=>`Rs ${Number(n||0).toLocaleString('en-NP',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
const newCheckoutKey=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');

export function StoreShell({children,categories,content,onlineEnabled,profilesEnabled}){
  const theme = { ...websiteThemeProps(content), 'data-storefront-layout': websiteLayout(content) };
  return <><div className="sf store-shared-header" {...theme}><div className="gingham-strip" aria-hidden="true"/><SiteHeader categories={categories} content={content} onlineEnabled={onlineEnabled} profilesEnabled={profilesEnabled}/></div><div className="storefront" {...theme}><main>{children}</main></div></>;
}
export function Cart(){
  const [lines,setLines]=useState(null),[quote,setQuote]=useState(null),[customer,setCustomer]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[quoting,setQuoting]=useState(true),[key,setKey]=useState(''),[form,setForm]=useState({customer_name:'',customer_phone:'',customer_email:'',shipping_address:'',delivery_notes:'',fulfillment_type:'PICKUP',payment_method:'cash',coupon_code:''});
  useEffect(()=>{storeFetch('session').then(d=>setCustomer(d.customer)).catch(e=>setError(e.message)).finally(()=>{setLines(readBag());setKey(newCheckoutKey());});},[]);
  useEffect(()=>{if(!lines?.length)return;let active=true;const timer=setTimeout(()=>{setQuoting(true);storeFetch('quote',{lines,fulfillment_type:form.fulfillment_type,coupon_code:form.coupon_code}).then(d=>{if(active){setQuote(d);setError('');setQuoting(false);}}).catch(e=>{if(active){setError(e.message);setQuoting(false);setQuote(null);}});},200);return()=>{active=false;clearTimeout(timer);};},[lines,form.fulfillment_type,form.coupon_code]);
  const update=(id,q)=>{setQuoting(true);const next=lines.map(l=>l.variant_id===id?{...l,quantity:q}:l).filter(l=>l.quantity>0);writeBag(next);setLines(next);setKey(newCheckoutKey());};
  const field=(name,value)=>{if(['fulfillment_type','coupon_code'].includes(name))setQuoting(true);setForm(f=>({...f,[name]:value}));setKey(newCheckoutKey());};
  const place=async e=>{e.preventDefault();setBusy(true);setError('');try{const fresh=await storeFetch('quote',{...form,lines});if(fresh.quote_token!==quote.quote_token){setQuote(fresh);setError(`Price updated from ${cash(quote.total)} to ${cash(fresh.total)}. Review your items and select Place order to continue.`);setBusy(false);return;}const signature=JSON.stringify({...form,lines});let saved;try{saved=JSON.parse(localStorage.getItem('shop99_checkout_attempt')||'null');}catch{}const requestKey=saved?.signature===signature?saved.key:key;localStorage.setItem('shop99_checkout_attempt',JSON.stringify({signature,key:requestKey}));const order=await storeFetch('orders',{...form,lines,quote_token:quote.quote_token,idempotency_key:requestKey});writeBag([]);localStorage.removeItem('shop99_checkout_attempt');window.location.assign('/store/orders/'+order.id);}catch(e){setError(e.message);if(e.status===409){try{setQuote(await storeFetch('quote',{...form,lines}));}catch{setQuote(null);}}setBusy(false);}};
  if(lines&&!lines.length)return <section className="store-empty"><h1>Your bag is waiting.</h1><Link href="/store">Explore the collection →</Link></section>;
  const deliveryLabel=quote?.delivery_estimate||cash(quote?.delivery_charge);
  return <section className="store-checkout"><p className="store-eyebrow">YOUR SELECTION</p><h1>Bag & checkout</h1>{error&&<p role="alert" className="store-alert">{error}</p>}<div className="store-checkout-columns"><div>{quote?.lines.map(l=><article className="store-cart-line" key={l.variant_id}><div className="store-cart-photo">{l.image?<img src={l.image} alt={l.title} loading="lazy" />:<span aria-hidden="true">{l.title?.slice(0,1)}</span>}</div><div className="store-cart-info"><h2>{l.title}</h2><p>{l.variant_name}</p><small>{l.price.reason}</small><p>{cash(l.price.unit_price)} each</p>{l.discount>0&&<p>Discount: {cash(l.discount)}</p>}<p>Line total: {cash(l.line_total)}</p></div><label>Quantity<input aria-label={`Quantity for ${l.title}`} type="number" min="0" max="99" value={lines.find(r=>r.variant_id===l.variant_id)?.quantity||0} onChange={e=>update(l.variant_id,Math.min(99,Math.max(0,Math.trunc(Number(e.target.value)||0))))}/></label><button onClick={()=>update(l.variant_id,0)}>Remove</button></article>)}{!quote&&<p>Checking your selection…</p>}<p className="store-note">Prices and availability are checked again when you place your order. Your bag does not hold stock.</p></div><form className="store-checkout-form" onSubmit={place}><h2>Make it yours</h2><p>{customer?`Signed in as ${customer.name}`:'Guest checkout · no account needed'}</p><label>Full name<input required maxLength="100" autoComplete="name" value={form.customer_name} onChange={e=>field('customer_name',e.target.value)}/></label><label>Phone<input required type="tel" autoComplete="tel" maxLength="24" value={form.customer_phone} onChange={e=>field('customer_phone',e.target.value)}/></label><label>Email (optional)<input type="email" autoComplete="email" maxLength="160" value={form.customer_email} onChange={e=>field('customer_email',e.target.value)} placeholder="For a copy of your order number"/></label><label>Receive your order<select value={form.fulfillment_type} onChange={e=>field('fulfillment_type',e.target.value)}><option value="PICKUP">Collect in store</option>{quote?.delivery_enabled&&<option value="DELIVERY">Delivery</option>}</select></label>{form.fulfillment_type==='DELIVERY'?<><label>Delivery address and area<textarea required minLength="10" maxLength="500" value={form.shipping_address} onChange={e=>field('shipping_address',e.target.value)}/></label><label>Delivery notes<textarea maxLength="500" value={form.delivery_notes} onChange={e=>field('delivery_notes',e.target.value)}/></label>{quote?.delivery_is_range&&<p className="store-note">Delivery is typically {quote.delivery_estimate} depending on your area. The store confirms the exact fee after you order.</p>}</>:<p className="store-note">{quote?.pickup_instructions}</p>}<label>Coupon<input maxLength="80" value={form.coupon_code} onChange={e=>field('coupon_code',e.target.value)}/></label><label>Payment<select value={form.payment_method} onChange={e=>field('payment_method',e.target.value)}>{(quote?.payment_methods||['cash']).map(m=><option key={m} value={m}>{m==='cash'?'Cash on collection / delivery':'Manual bank / QR payment'}</option>)}</select></label>{form.payment_method==='online'&&<p>{quote?.payment_instructions} Payment is pending until the store verifies it.</p>}<dl className="store-totals"><div><dt>Items</dt><dd>{cash(quote?.subtotal)}</dd></div><div><dt>Discount</dt><dd>−{cash(quote?.discount)}</dd></div><div><dt>Tax</dt><dd>{cash(quote?.tax)}</dd></div><div><dt>Delivery</dt><dd>{form.fulfillment_type==='DELIVERY'?deliveryLabel:cash(0)}{quote?.delivery_is_range&&form.fulfillment_type==='DELIVERY'?<small className="store-totals-hint"> estimate</small>:null}</dd></div><div className="store-total"><dt>{quote?.delivery_is_range&&form.fulfillment_type==='DELIVERY'?'Items total':'Total'}</dt><dd>{cash(quote?.total)}</dd></div></dl>{quote?.conflicts.map((c,i)=><p role="alert" key={i}>{c}</p>)}<button className="store-primary" disabled={busy||quoting||!quote||!!quote.conflicts.length}>{busy?'Placing order…':'Place order'}</button><p className="store-note">Save your order number from the next page. You can also look it up later with this phone on Track order.</p></form></div></section>;
}
const prettyStatus=(value)=>String(value||'').replaceAll('_',' ').toLowerCase().replace(/\b\w/g,(c)=>c.toUpperCase());

export function Orders({id}){
  const [reprice,setReprice]=useState(null),[data,setData]=useState(null),[error,setError]=useState(''),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const [track,setTrack]=useState({order_number:'',phone:''});
  const load=()=>storeFetch(id?'order?id='+id:'orders').then(setData);
  useEffect(()=>{
    let active=true;
    const params=typeof window!=='undefined'?new URLSearchParams(window.location.search):null;
    if(!id&&params?.get('order'))setTrack((t)=>({...t,order_number:params.get('order')||''}));
    if(id||params?.get('track')!=='1'){
      storeFetch(id?'order?id='+id:'orders').then(d=>active&&setData(d)).catch(e=>active&&setError(e.message));
    }
    return()=>{active=false;};
  },[id]);
  const act=async action=>{setBusy(true);try{const r=await storeFetch(action,{id,reason});setMessage(r.message||'Order updated.');await load();}catch(e){setError(e.message);}finally{setBusy(false);}};
  const lookup=async e=>{e.preventDefault();setBusy(true);setError('');try{setData(await storeFetch('track',{order_number:track.order_number,phone:track.phone}));}catch(err){setError(err.message);setData(null);}finally{setBusy(false);}};
  const trackAnother=()=>{setData(null);setError('');setMessage('');setReason('');setReprice(null);};
  const showing=data&&(id||data.order_number);
  const payLabel=data?.payment_status==='PAID'?'Payment received.':(data?.payment_intent?.next_step||'Pay when you collect your order.');
  const showPayCallout=!!(data?.payment_intent?.instructions&&data.payment_intent.instructions!==payLabel);
  const steps=[
    {key:'prepare',label:'Wait for the store to prepare your order.',done:['READY','SHIPPED','DELIVERED'].includes(data?.status)},
    {key:'pay',label:payLabel,done:data?.payment_status==='PAID'},
    {key:'collect',label:data?.fulfillment_type==='PICKUP'?(data?.pickup_instructions||'Collect from our store after your order is ready.'):(data?.shipping_address?`Delivery to ${data.shipping_address}`:'We will arrange delivery when ready.'),done:data?.status==='DELIVERED'},
  ];
  return <section className="store-orders"><p className="store-eyebrow">WITH YOU, EVERY STEP</p><h1>{showing?'Your order':'Your orders'}</h1>{error&&<p className="store-alert" role="alert">{error}</p>}
    {!id&&!showing&&<form className="store-track-form" onSubmit={lookup}><h2>Track an order</h2><p className="store-note">Enter the order number from your confirmation and the phone you used at checkout.</p><label>Order number<input required value={track.order_number} onChange={e=>setTrack({...track,order_number:e.target.value})} placeholder="WEB-1001" autoComplete="off"/></label><label>Phone<input required type="tel" value={track.phone} onChange={e=>setTrack({...track,phone:e.target.value})} autoComplete="tel"/></label><button className="store-primary" disabled={busy}>{busy?'Looking up…':'Track order'}</button></form>}
    {showing?<div className="store-order-card">
      <div className="store-order-hero">
        <p className="store-order-number" aria-label="Order number">{data.order_number}</p>
        <p className="store-note">Keep this number. A sale receipt is issued when fulfillment is completed.</p>
        <div className="store-order-pills"><span className="store-pill store-pill-status">{prettyStatus(data.status)}</span><span className="store-pill store-pill-pay">{prettyStatus(data.payment_status)}</span></div>
        <p className="store-order-meta">{data.fulfillment_type==='PICKUP'?'Collection in store':'Delivery'} · {cash(data.total)}{Number(data.delivery_charge)>0?` · Delivery ${cash(data.delivery_charge)}`:''}</p>
        {data.reservation_expires_at&&data.can_cancel&&<p className="store-order-hold">Stock held until {new Date(data.reservation_expires_at).toLocaleString()}.</p>}
      </div>
      <ol className="store-order-steps">{steps.map(s=><li key={s.key} data-done={s.done?true:undefined}><span aria-hidden="true"/>{s.label}</li>)}</ol>
      {(showPayCallout||data.delivery_is_range)&&<div className="store-order-callout">{showPayCallout&&<p>{data.payment_intent.instructions}</p>}{data.delivery_is_range&&<p>Delivery is typically {data.delivery_estimate} depending on your area — the store confirms the exact amount.</p>}</div>}
      <div className="store-order-lines">{data.lines.map(l=><div key={l.variant_id} className="store-order-line"><div className="store-order-line-info"><strong>{l.title}</strong><span>{l.variant_name||'Standard'} × {l.quantity}</span></div><span className="store-order-line-price">{cash(l.unit_price)} each</span></div>)}</div>
      {(data.events||[]).length>0&&<ol className="store-timeline">{data.events.map((e,i)=><li key={i}><span>{prettyStatus(e.event)}</span><small>{new Date(e.created_at).toLocaleString()}</small></li>)}</ol>}
      {data.can_cancel&&id&&<div className="store-order-actions"><button type="button" className="store-ghost" disabled={busy} onClick={()=>act('cancel')}>Cancel order</button><button type="button" className="store-ghost" disabled={busy} onClick={async()=>{try{setReprice(await storeFetch('reprice',{id}));}catch(e){setError(e.message);}}}>Review current price</button>{reprice&&<div className="store-order-reprice" role="status"><p>Price updated from {cash(reprice.previous_total)} to {cash(reprice.total)}.</p><button type="button" className="store-primary" disabled={busy} onClick={async()=>{setBusy(true);try{await storeFetch('reprice',{id,accept:true,quote_token:reprice.quote_token});setReprice(null);await load();}catch(e){setError(e.message);}finally{setBusy(false);}}}>Accept updated order price</button></div>}</div>}
      {data.return_help&&<div className="store-order-returns"><h2>Need a return or exchange?</h2><p>{data.return_help}</p>{id?<><label>Reason<textarea value={reason} maxLength="500" onChange={e=>setReason(e.target.value)}/></label><button type="button" className="store-primary" disabled={busy||reason.trim().length<5} onClick={()=>act('return-request')}>Request a return</button></>:null}{(data.returns||[]).map((r,i)=><p key={i}>{r.return_number} · {prettyStatus(r.status)} · {cash(r.refund_total)}</p>)}</div>}
      {message&&<p className="store-order-message" role="status">{message}</p>}
      {!id&&<div className="store-order-actions"><button type="button" className="store-ghost" onClick={trackAnother}>Track another order</button></div>}
    </div>:!id&&<div className="store-order-list">{(data?.orders||[]).map(o=><Link className="store-order-row" key={o.id} href={'/store/orders/'+o.id}><strong>{o.order_number}</strong><span>{prettyStatus(o.status)}</span><span>{cash(o.total)} →</span></Link>)}{data?.orders?.length===0&&<p className="store-note">No orders in this browser yet. Use Track order above with your number and phone.</p>}</div>}</section>;
}
function PurchaseHistory() {
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    storeFetch('history')
      .then(data => { if (active) setHistory(data); })
      .catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [attempt]);

  return (
    <section className="store-purchase-history" aria-labelledby="store-purchases-heading">
      <h2 id="store-purchases-heading">Purchases</h2>
      {error ? (
        <>
          <p className="store-alert" role="alert">{error}</p>
          <button type="button" onClick={() => { setError(''); setAttempt(attempt + 1); }}>Try again</button>
        </>
      ) : !history ? (
        <p role="status">Loading purchases…</p>
      ) : (
        <>
          {history.reviewPrompts?.length > 0 && (
            <section className="store-account-message" aria-labelledby="recent-review-heading">
              <h3 id="recent-review-heading">Review your recent purchases</h3>
              <ul className="store-profile-links">
                {history.reviewPrompts.map(product => (
                  <li key={product.id}><Link href={`/products/${encodeURIComponent(product.slug)}#customer-reviews`}>Review {product.name}</Link></li>
                ))}
              </ul>
            </section>
          )}
          {!history.sales.length && <p>No purchases are linked to your profile yet.</p>}
          {history.sales.length === 50 && <p className="store-note">Showing your 50 most recent sales.</p>}
          {history.sales.map(sale => (
            <article className="store-purchase" key={sale.id}>
              <header className="store-purchase-header">
                <div>
                  <h3>{sale.sale_number || 'Purchase'}</h3>
                  <p>{formatNepalDate(sale.completed_at || sale.created_at)} · {sale.channel === 'online' ? 'Online' : 'In store'}</p>
                </div>
                <div>
                  {sale.is_voided ? <strong>Voided</strong> : (
                    <>
                      <strong>Amount paid {cash(sale.amount_paid)}</strong>
                      {Number(sale.amount_due) > 0 && <p>Balance due {cash(sale.amount_due)}</p>}
                    </>
                  )}
                </div>
              </header>
              {sale.lines.length > 0 && (
                <ul className="store-purchase-items" aria-label="Purchased items">
                  {sale.lines.map(item => (
                    <li key={item.id}>
                      <h4>{item.product_name_snapshot}</h4>
                      {item.variant_name_snapshot && <p>{item.variant_name_snapshot}</p>}
                      <p>Quantity {Number(item.quantity)}</p>
                      <p>Item subtotal <strong>{cash(item.net_amount)}</strong></p>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          ))}
          <details className="store-balance-history">
            <summary>View loyalty and store credit history</summary>
            <h3>Loyalty</h3>
            {history.loyalty.length ? history.loyalty.map((entry, index) => (
              <p key={index}>{prettyStatus(entry.type)} · {Number(entry.points) > 0 ? '+' : ''}{entry.points} pts · balance {entry.balance_after} · {formatNepalDate(entry.created_at)}</p>
            )) : <p className="store-note">No loyalty activity yet.</p>}
            <h3>Store credit</h3>
            {history.credit.length ? history.credit.map((entry, index) => (
              <p key={index}>{prettyStatus(entry.type)} · {cash(entry.amount)} · balance {cash(entry.balance_after)} · {formatNepalDate(entry.created_at)}</p>
            )) : <p className="store-note">No store credit activity yet.</p>}
          </details>
        </>
      )}
    </section>
  );
}

export function Account({ recoveryLinks }) {
  const [customer, setCustomer] = useState(undefined);
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', username: '', phone: '', password: '' });
  const [resetToken, setResetToken] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    function readResetLink() {
      const token = new URLSearchParams(window.location.hash.slice(1)).get('reset') || '';
      setResetToken(token);
      setMode(previous => token ? 'reset-confirm' : previous === 'reset-confirm' ? 'login' : previous);
    }
    window.addEventListener('hashchange', readResetLink);
    storeFetch('session').then(data => setCustomer(data.customer)).catch(error => {
      setError(error.message);
      setCustomer(null);
    }).finally(readResetLink);
    return () => window.removeEventListener('hashchange', readResetLink);
  }, []);

  async function updateSession(action, body) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await storeFetch(action, body);
      setForm(previous => ({ ...previous, password: '' }));
      if (action === 'logout' || action === 'reset-password') {
        setCustomer(null);
        setMode('login');
        if (action === 'reset-password') {
          clearResetLink();
          setMessage('Password updated. Sign in with your new password.');
        }
      } else if (action === 'recovery-phone') {
        setMessage('Recovery phone saved.');
      } else {
        setCustomer((await storeFetch('session')).customer);
      }
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }

  function clearResetLink() {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    setResetToken('');
  }

  function changeMode(next) {
    if (mode === 'reset-confirm') clearResetLink();
    setMode(next);
    setError('');
    setMessage('');
    setForm(previous => ({ ...previous, password: '' }));
  }

  function field(name) {
    return {
      value: form[name],
      onChange: event => setForm({ ...form, [name]: event.target.value }),
    };
  }

  const accountAction = {
    login: 'account',
    register: 'register',
    'reset-confirm': 'reset-password',
  }[mode];
  const submitLabel = {
    login: 'Sign in',
    register: 'Create profile',
    'reset-confirm': 'Reset password',
  }[mode];
  const recoveryKind = mode === 'forgot-password' ? 'password' : mode === 'forgot-username' ? 'username' : null;
  const signedInProfile = customer && mode !== 'reset-confirm';

  return (
    <section className={signedInProfile ? 'store-account store-profile' : 'store-account'}>
      <header className={signedInProfile ? 'store-profile-header' : undefined}>
        <h1>{mode === 'reset-confirm' ? 'Set a new password' : customer ? `Hello, ${customer.name}` : 'Your profile'}</h1>
        {signedInProfile && <button type="button" disabled={busy} onClick={() => updateSession('logout', {})}>Sign out</button>}
      </header>
      {error && <p role="alert" className="store-alert">{error}</p>}
      {message && <p className="store-account-message" role="status">{message}</p>}
      {customer === undefined ? <p role="status">Loading profile…</p> : signedInProfile ? (
        <>
          <div className="store-profile-links">
            <Link href="/store/orders">View your orders</Link>
            <Link href="/store/account/warranty">Warranty &amp; service requests</Link>
          </div>
          <div className="store-profile-balances">
            <p>Loyalty points <strong>{customer.loyalty_points}</strong></p>
            <p>Store credit <strong>{cash(customer.store_credit)}</strong></p>
          </div>
          <p className="store-note">Ask staff to redeem loyalty points or store credit after they confirm who you are.</p>
          <PurchaseHistory />
          <details className="store-balance-history store-profile-security">
            <summary>Manage recovery phone</summary>
            <form onSubmit={event => { event.preventDefault(); updateSession('recovery-phone', { phone: form.phone, password: form.password }); }}>
              <p>The store uses this number to find your profile when you need a password reset.</p>
              <label>Recovery phone<input required type="tel" autoComplete="tel" maxLength="24" {...field('phone')} /></label>
              <label>Current password<input required type="password" autoComplete="current-password" maxLength="128" {...field('password')} /></label>
              <button type="submit" disabled={busy}>Save recovery phone</button>
            </form>
          </details>
        </>
      ) : (
        <>
          {recoveryKind ? (
            <div>
              <h2>{recoveryKind === 'password' ? 'Forgot your password?' : 'Forgot your username?'}</h2>
              <p>{recoveryKind === 'password'
                ? 'Have your username and profile phone number ready. Staff will verify your identity and give you a reset link.'
                : 'Have your name and profile phone number ready. Staff will verify your identity before sharing your username.'}</p>
              <ul className="store-account-actions">
                {recoveryLinks[recoveryKind].map(link => (
                  <li key={link.href}><a className="store-account-warranty" href={link.href}>{link.label}</a></li>
                ))}
              </ul>
            </div>
          ) : (
            <form onSubmit={event => {
              event.preventDefault();
              updateSession(accountAction, mode === 'reset-confirm'
                ? { reset_token: resetToken, password: form.password }
                : { ...form, action: 'login' });
            }}>
              {mode === 'register' && <label>Full name<input required autoComplete="name" maxLength="100" {...field('name')} /></label>}
              {mode !== 'reset-confirm' && <label>Username<input required autoComplete="username" maxLength="100" autoCapitalize="none" {...field('username')} /></label>}
              {mode === 'register' && <label>Phone number<input required type="tel" autoComplete="tel" maxLength="24" {...field('phone')} /></label>}
              <label>
                {mode === 'reset-confirm' ? 'New password' : 'Password'}
                <input required type="password" minLength="12" maxLength={mode === 'login' ? 128 : 72}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'} {...field('password')} />
              </label>
              <button className="store-primary" disabled={busy}>{busy ? 'Please wait…' : submitLabel}</button>
            </form>
          )}
          <div className="store-account-actions">
            {mode === 'login' ? (
              <>
                {recoveryLinks.password.length > 0 && <button type="button" disabled={busy} onClick={() => changeMode('forgot-password')}>Forgot password?</button>}
                {recoveryLinks.username.length > 0 && <button type="button" disabled={busy} onClick={() => changeMode('forgot-username')}>Forgot username?</button>}
                <button type="button" disabled={busy} onClick={() => changeMode('register')}>Create a profile</button>
              </>
            ) : <button type="button" disabled={busy} onClick={() => changeMode('login')}>{customer ? 'Back to profile' : 'Back to sign in'}</button>}
            <Link className="store-account-warranty" href="/store/account/warranty">Warranty &amp; service requests</Link>
          </div>
        </>
      )}
    </section>
  );
}
