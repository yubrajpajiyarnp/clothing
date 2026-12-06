import { ensureRetailCommerceSchema } from '@/lib/retail-commerce-schema.js';
import { ensureOnlineStoreSettings } from '@/lib/retail-storefront.js';
import { publishOnlineProducts } from '@/lib/retail-online-publishing.js';
import { NextResponse } from 'next/server';
import Database from '@/lib/db/index.js';
import { requireAuth,handleRouteError } from '@/lib/api-guard.js';
import { createCustomerInvite } from '@/lib/retail-public-security.js';
import { auditPriceChange } from '@/lib/retail-price-management.js';
import { customerProfilesEnabled } from '@/lib/customer-profile-settings.js';

function publicSettingsRow(row) {
  if (!row) return row;
  const { smtp_pass, ...safe } = row;
  return { ...safe, has_smtp_pass: !!smtp_pass, smtp_pass: '' };
}

export async function GET(request){
  try{
    const auth=await requireAuth(request,{roles:['admin'],permission:'catalog.manage'});
    if(auth.error)return auth.error;
    const db=Database.getInstance();
    await ensureRetailCommerceSchema(db);
    await ensureOnlineStoreSettings(db);
    return NextResponse.json(publicSettingsRow(await db.get('SELECT * FROM retail_online_settings WHERE id=1')));
  }catch(e){return handleRouteError(e,'Could not load storefront settings');}
}

export async function POST(request){
  try{
    const auth=await requireAuth(request,{roles:['admin'],permission:'catalog.manage'});if(auth.error)return auth.error;
    const db=Database.getInstance();
    await ensureRetailCommerceSchema(db);
    await ensureOnlineStoreSettings(db);
    const input=await request.json();
    if (input.action === 'invite' && !await customerProfilesEnabled(db)) {
      return NextResponse.json({ error: 'Enable customer profiles in Customers before issuing account links.' }, { status: 409 });
    }
    if (input.action === 'issue_password_reset') return NextResponse.json({ error: 'Use Customer profiles in the Customers section to issue reset links.' }, { status: 410 });
    if(input.action==='bulk_online')return NextResponse.json(await publishOnlineProducts(db,input,auth.user.id));
    if(input.action==='invite'){
      if(input.identity_verified!==true)return NextResponse.json({error:'Verify customer identity before issuing an account activation code.'},{status:400});
      const result=await db.transaction(async tx=>{const invite=await createCustomerInvite(tx,Number(input.customer_id),auth.user.id);await auditPriceChange(tx,auth.user.id,'CUSTOMER_ONLINE_INVITE',Number(input.customer_id),null,{customer_id:Number(input.customer_id)},'Customer identity verified by staff');return invite;});return NextResponse.json(result);
    }
    const reason=String(input.reason||'').trim();if(!reason)throw Object.assign(new Error('Enter a change reason'),{status:400});
    const feeMin=Number(input.delivery_fee_min ?? input.delivery_fee ?? 0);
    const feeMax=Number(input.delivery_fee_max ?? input.delivery_fee_min ?? input.delivery_fee ?? 0);
    const before=await db.get('SELECT * FROM retail_online_settings WHERE id=1');
    const smtpPass=String(input.smtp_pass||'').trim() ? String(input.smtp_pass).slice(0,200) : (before?.smtp_pass || null);
    const row={
      brand_color:String(input.brand_color||'#20372e'),
      logo_url:String(input.logo_url||'').trim().slice(0,2000)||null,
      contact_text:String(input.contact_text||'').slice(0,500),
      hero_text:String(input.hero_text||'').slice(0,500),
      guest_enabled:input.guest_enabled===false||input.guest_enabled===0?0:1,
      enabled:input.enabled?1:0,
      store_name:String(input.store_name||'').trim().slice(0,100),
      pickup_instructions:String(input.pickup_instructions||'').slice(0,1000),
      delivery_enabled:input.delivery_enabled?1:0,
      delivery_fee:Math.min(feeMin,feeMax),
      delivery_fee_min:Math.min(feeMin,feeMax),
      delivery_fee_max:Math.max(feeMin,feeMax),
      free_delivery_threshold:input.free_delivery_threshold==null||input.free_delivery_threshold===''?null:Number(input.free_delivery_threshold),
      reservation_minutes:Number(input.reservation_minutes),
      manual_payment_enabled:input.manual_payment_enabled?1:0,
      payment_instructions:String(input.payment_instructions||'').slice(0,1000),
      return_policy:String(input.return_policy||'').slice(0,1000),
      smtp_host:String(input.smtp_host||'').trim().slice(0,200)||null,
      smtp_port:input.smtp_port===''||input.smtp_port==null?587:Number(input.smtp_port),
      smtp_user:String(input.smtp_user||'').trim().slice(0,200)||null,
      smtp_pass:smtpPass,
      smtp_from:String(input.smtp_from||'').trim().slice(0,200)||null,
      smtp_secure:input.smtp_secure?1:0,
    };
    if(!/^#[0-9a-f]{6}$/i.test(row.brand_color)||(row.logo_url&&!/^\/(?:uploads|api\/media)\/(?:products|menu)\/[a-zA-Z0-9_.-]+$/.test(row.logo_url)))throw Object.assign(new Error('Use a #RRGGBB brand color and an uploaded menu image for the logo.'),{status:400});
    if(!row.store_name||!Number.isFinite(row.delivery_fee_min)||!Number.isFinite(row.delivery_fee_max)||row.delivery_fee_min<0||row.delivery_fee_max>99999||row.free_delivery_threshold!=null&&(!Number.isFinite(row.free_delivery_threshold)||row.free_delivery_threshold<0)||!Number.isInteger(row.reservation_minutes)||row.reservation_minutes<15||row.reservation_minutes>1440)throw Object.assign(new Error('Check store name, delivery fee range and reservation time (15–1440 minutes).'),{status:400});
    if(row.smtp_host&&(!row.smtp_user||(!row.smtp_pass&&!before?.smtp_pass)))throw Object.assign(new Error('SMTP host needs a username and password.'),{status:400});
    if(row.smtp_port!=null&&(!Number.isInteger(row.smtp_port)||row.smtp_port<1||row.smtp_port>65535))throw Object.assign(new Error('Enter a valid SMTP port.'),{status:400});
    await db.transaction(async tx=>{
      const locked=await tx.get(`SELECT * FROM retail_online_settings WHERE id=1${tx.driver==='postgres'?' FOR UPDATE':''}`);
      await tx.run(`UPDATE retail_online_settings SET ${Object.keys(row).map(k=>k+'=?').join(',')} WHERE id=1`,Object.values(row));
      const auditRow={...row,smtp_pass:row.smtp_pass?'***':null};
      await auditPriceChange(tx,auth.user.id,'STOREFRONT_SETTINGS',1,{...locked,smtp_pass:locked?.smtp_pass?'***':null},auditRow,reason);
    });
    return NextResponse.json({ok:true});
  }catch(e){return handleRouteError(e,'Could not save storefront settings');}
}
