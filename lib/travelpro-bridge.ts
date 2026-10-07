import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { provisionTravelPro } from '@/lib/travelpro-provision'
const SOURCE='https://www.usetravelpro.com'
const TARGET='travelmatch'
const ORIGIN='https://travelmatch-bice.vercel.app'
const COOKIE='tp-bridge-'+TARGET
const hash=(v:string)=>createHash('sha256').update(v).digest('base64url')
const matches=(a:string,b:string)=>a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b))
export async function start(request:NextRequest){
 const verifier=randomBytes(32).toString('base64url'),state=randomBytes(32).toString('base64url')
 const record=request.nextUrl.searchParams.get('record')||''
 if(record.length>200)return NextResponse.json({error:'Registro inválido.'},{status:400})
 const url=new URL('/'+TARGET+'.html',SOURCE);url.searchParams.set('connect','1');url.searchParams.set('challenge',hash(verifier));url.searchParams.set('state',state);if(record)url.searchParams.set('record',record)
 const response=NextResponse.redirect(url);response.cookies.set(COOKIE,JSON.stringify({verifier,state}),{httpOnly:true,secure:true,sameSite:'lax',path:'/api/travelpro',maxAge:600});response.headers.set('Cache-Control','no-store');response.headers.set('Referrer-Policy','no-referrer');return response
}
export async function callback(request:NextRequest){
 try{
  const jar=await cookies(),raw=jar.get(COOKIE)?.value;jar.delete({name:COOKIE,path:'/api/travelpro'})
  if(!raw)throw Error('Inicie o acesso novamente pelo TravelPro.')
  const saved=JSON.parse(raw),state=request.nextUrl.searchParams.get('state')||'',code=request.nextUrl.searchParams.get('code')||''
  if(!/^[A-Za-z0-9_-]{43}$/.test(state)||!matches(state,saved.state))throw Error('Acesso inválido. Volte ao TravelPro.')
  const response=await fetch(SOURCE+'/api/ecosystem/exchange',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,verifier:saved.verifier,target:TARGET}),cache:'no-store',signal:AbortSignal.timeout(15000),redirect:'error'})
  if(!response.ok)throw Error('Acesso expirado. Volte ao TravelPro e tente novamente.')
  const identity=await response.json()
  if(identity.issuer!==SOURCE||identity.audience!==TARGET||!identity.included||!identity.email||!identity.workspaceId||!identity.userId)throw Error('Identidade inválida.')
  const admin=createSupabaseAdminClient()
  const link=await admin.auth.admin.generateLink({type:'magiclink',email:identity.email,options:{data:{name:identity.name,responsible_name:identity.name,agency_name:identity.agency,account_type:'agency'}}})
  if(link.error||!link.data.user||!link.data.properties.hashed_token)throw Error('Não foi possível preparar o acesso. Tente novamente.')
  const user=link.data.user,previous=user.app_metadata?.travelpro
  if(previous&&(previous.workspaceId!==identity.workspaceId||previous.userId!==identity.userId))throw Error('Esta conta já está vinculada a outra agência TravelPro. Contate o suporte para revisar o vínculo.')
  const destination=await provisionTravelPro(admin,user,identity)
  const updated=await admin.auth.admin.updateUserById(user.id,{app_metadata:{...user.app_metadata,travelpro:{workspaceId:identity.workspaceId,userId:identity.userId,agencyId:destination.agencyId,included:true,accessUntil:Date.now()+86400000}}})
  if(updated.error)throw Error('Não foi possível vincular o acesso.')
  const client=await createSupabaseServerClient();if(!client)throw Error('Serviço de autenticação indisponível.')
  const session=await client.auth.verifyOtp({token_hash:link.data.properties.hashed_token,type:'magiclink'})
  if(session.error)throw Error('Não foi possível concluir a entrada. Tente novamente pelo TravelPro.')
  const result=NextResponse.redirect(new URL(destination.path,ORIGIN));result.headers.set('Cache-Control','no-store');result.headers.set('Referrer-Policy','no-referrer');return result
 }catch(error){
  console.error('TravelPro bridge:',error instanceof Error?error.message:'Falha')
  return new NextResponse('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Acesso TravelPro</title><body style="font:16px system-ui;max-width:600px;margin:10vh auto;padding:24px"><h1>Não foi possível concluir</h1><p>Volte ao TravelPro e tente novamente. Se a conta já pertencer a outra agência ou estiver suspensa, peça ao suporte para revisar o vínculo.</p><a href="'+SOURCE+'/'+TARGET+'.html">Voltar ao TravelPro</a></body></html>',{status:400,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer'}})
 }
}
