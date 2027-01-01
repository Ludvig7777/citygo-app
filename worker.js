const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const enc = new TextEncoder();
async function hmac(keyBytes, message) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
}
async function authenticate(request, env) {
  const initData = request.headers.get("X-Telegram-Init-Data") || "";
  if (!initData || !env.TELEGRAM_BOT_TOKEN) throw new Error("Telegram authentication required");
  const p = new URLSearchParams(initData), hash = p.get("hash");
  if (!hash) throw new Error("Invalid Telegram data");
  p.delete("hash");
  const check = [...p.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => `${k}=${v}`).join("\n");
  const secret = await hmac(enc.encode("WebAppData"), env.TELEGRAM_BOT_TOKEN);
  const expected = hex(await hmac(secret, check));
  if (expected.length !== hash.length) throw new Error("Invalid Telegram signature");
  let mismatch = 0; for (let i=0;i<hash.length;i++) mismatch |= expected.charCodeAt(i) ^ hash.charCodeAt(i);
  if (mismatch) throw new Error("Invalid Telegram signature");
  const authDate = Number(p.get("auth_date"));
  const now = Date.now()/1000;
  if (!authDate || authDate > now + 30 || now - authDate > 86400) throw new Error("Telegram session expired; reopen the app");
  let user; try { user = JSON.parse(p.get("user") || "null"); } catch { throw new Error("Invalid Telegram user"); }
  if (!user?.id) throw new Error("Telegram user missing");
  return { id: String(user.id), name: [user.first_name,user.last_name].filter(Boolean).join(" ") || "Пользователь", username: user.username || null };
}
function supa(env, path, init={}) {
  return fetch(env.SUPABASE_URL + "/rest/v1/" + path, { ...init, headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY, "content-type": "application/json", ...(init.headers||{}) } });
}
async function body(req) { try { return await req.json(); } catch { throw new Error("Некорректный JSON"); } }
async function isCourier(env, id) {
  const r = await supa(env, `courier_allowlist?telegram_id=eq.${encodeURIComponent(id)}&active=eq.true&select=telegram_id`);
  if (!r.ok) throw new Error("Database error");
  return (await r.json()).length > 0;
}
async function isAdmin(env, id) { return String(env.OWNER_TELEGRAM_ID || "") === id; }
export default {
 async fetch(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || env.ALLOWED_ORIGIN || "").split(",").map(x=>x.trim()).filter(Boolean);
  const cors = { "access-control-allow-origin": allowed.includes(origin) ? origin : "null", "access-control-allow-headers": "content-type,x-telegram-init-data", "access-control-allow-methods": "GET,POST,OPTIONS", "vary": "Origin" };
  if (request.method === "OPTIONS") return new Response(null,{status:204,headers:cors});
  const run = async () => {
   const url = new URL(request.url), path = url.pathname;
   // Public, read-only diagnostic: never returns credentials or Telegram API error details.
   if (request.method === "GET" && path === "/health") {
    let telegramApiReachable = false, telegramTokenValid = null, telegramBotMatches = null;
    if (env.TELEGRAM_BOT_TOKEN) {
     try {
      const check = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/getMe");
      telegramApiReachable = true;
      const result = await check.json();
      telegramTokenValid = check.ok && result?.ok === true;
      telegramBotMatches = telegramTokenValid && String(result?.result?.username || "").toLowerCase() === "citygo_spb_bot";
     } catch (_) {}
    }
    return json({
     service: "CITYGO API",
     telegram_token_configured: !!env.TELEGRAM_BOT_TOKEN,
     telegram_api_reachable: telegramApiReachable,
     telegram_token_valid: telegramTokenValid,
     telegram_bot_matches: telegramBotMatches,
     supabase_configured: !!(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY),
     owner_configured: !!env.OWNER_TELEGRAM_ID
    });
   }
   if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY || !env.TELEGRAM_BOT_TOKEN || !env.OWNER_TELEGRAM_ID) return json({error:"Worker secrets are not configured"},500);
   const user = await authenticate(request,env);
   if (request.method === "GET" && path === "/api/me") return json({user,isAdmin:await isAdmin(env,user.id),isCourier:await isCourier(env,user.id)});
   if (request.method === "POST" && path === "/api/orders") {
    const b=await body(request), a=String(b.point_a||"").trim(), z=String(b.point_b||"").trim(), d=String(b.description||"").trim(), price=Number(b.price);
    if(!a||!z||!d||a.length>180||z.length>180||d.length>700||!Number.isInteger(price)||price<1||price>100000) return json({error:"Проверь поля заказа"},400);
    const r=await supa(env,"orders",{method:"POST",headers:{Prefer:"return=representation"},body:JSON.stringify({customer_id:user.id,customer_name:user.name,point_a:a,point_b:z,description:d,price,contact:String(b.contact||"").trim().slice(0,100)||null,status:"open"})});
    const data=await r.json(); return json(r.ok?{order:data[0]}:{error:"Не удалось создать заказ"},r.ok?201:500);
   }
   if (request.method === "GET" && path === "/api/orders/feed") {
    if(!(await isCourier(env,user.id)) && !(await isAdmin(env,user.id))) return json({error:"Доступ только для приглашённых курьеров"},403);
    const r=await supa(env,"orders?status=eq.open&select=id,customer_name,point_a,point_b,description,price,created_at&order=created_at.desc");
    return json(r.ok?{orders:await r.json()}:{error:"Ошибка базы данных"},r.ok?200:500);
   }
   if (request.method === "GET" && path === "/api/orders/mine") {
    const q=`orders?or=(customer_id.eq.${encodeURIComponent(user.id)},courier_id.eq.${encodeURIComponent(user.id)})&select=*&order=created_at.desc`;
    const r=await supa(env,q); return json(r.ok?{orders:await r.json()}:{error:"Ошибка базы данных"},r.ok?200:500);
   }
   const claim=path.match(/^\/api\/orders\/([0-9a-f-]+)\/claim$/i);
   if(request.method==="POST" && claim){
    if(!(await isCourier(env,user.id))) return json({error:"Доступ только для приглашённых курьеров"},403);
    const r=await supa(env,`orders?id=eq.${claim[1]}&status=eq.open&customer_id=neq.${encodeURIComponent(user.id)}`,{method:"PATCH",headers:{Prefer:"return=representation"},body:JSON.stringify({courier_id:user.id,courier_name:user.name,status:"assigned"})});
    const rows=await r.json(); return json(r.ok?{claimed:rows.length===1}:{error:"Ошибка базы данных"},r.ok?200:500);
   }
   const state=path.match(/^\/api\/orders\/([0-9a-f-]+)\/status$/i);
   if(request.method==="POST" && state){
    if(!(await isCourier(env,user.id))) return json({error:"Доступ только для приглашённых курьеров"},403);
    const b=await body(request); if(!["picked_up","delivered"].includes(b.status)) return json({error:"Недопустимый статус"},400);
    const expected=b.status==="picked_up"?"assigned":"picked_up";
    const r=await supa(env,`orders?id=eq.${state[1]}&courier_id=eq.${encodeURIComponent(user.id)}&status=eq.${expected}`,{method:"PATCH",headers:{Prefer:"return=representation"},body:JSON.stringify({status:b.status})});
    const rows=await r.json(); return json(r.ok?{updated:rows.length===1}:{error:"Ошибка базы данных"},r.ok?200:500);
   }
   if(await isAdmin(env,user.id) && path==="/api/admin/couriers" && request.method==="GET"){
    const r=await supa(env,"courier_allowlist?select=telegram_id,display_name,active,created_at&order=created_at.desc");
    return json(r.ok?{couriers:await r.json()}:{error:"Ошибка базы данных"},r.ok?200:500);
   }
   if(await isAdmin(env,user.id) && path==="/api/admin/couriers" && request.method==="POST"){
    const b=await body(request), id=String(b.telegram_id||"").trim();
    if(!/^\d{5,20}$/.test(id)) return json({error:"Укажи корректный Telegram ID"},400);
    const r=await supa(env,"courier_allowlist?on_conflict=telegram_id",{method:"POST",headers:{Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify({telegram_id:id,display_name:String(b.display_name||"").slice(0,100)||null,active:true})});
    return json({success:r.ok},r.ok?200:500);
   }
   const block=path.match(/^\/api\/admin\/couriers\/([0-9]{5,20})$/);
   if(await isAdmin(env,user.id) && request.method==="POST" && block){
    const b=await body(request), r=await supa(env,`courier_allowlist?telegram_id=eq.${block[1]}`,{method:"PATCH",body:JSON.stringify({active:!!b.active})});
    return json({success:r.ok},r.ok?200:500);
   }
   return json({error:"Not found"},404);
  };
  try { const response=await run(); const h=new Headers(response.headers); for(const [k,v] of Object.entries(cors)) h.set(k,v); return new Response(response.body,{status:response.status,headers:h}); }
  catch(e){
   const message=e?.message||"Internal error";
   const authError=message.startsWith("Telegram")||message.startsWith("Invalid Telegram");
   const badRequest=message==="Некорректный JSON";
   const status=authError?401:badRequest?400:500;
   const response=json({error:status===500?"Внутренняя ошибка сервера":message},status);
   const h=new Headers(response.headers); for(const [k,v] of Object.entries(cors)) h.set(k,v);
   return new Response(response.body,{status:response.status,headers:h});
  }
 }
};