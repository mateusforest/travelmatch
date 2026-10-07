import { createHash } from 'node:crypto'
import type { User, SupabaseClient } from '@supabase/supabase-js'
const id=(s:string)=>{const h=createHash('sha256').update(s).digest('hex');return h.slice(0,8)+'-'+h.slice(8,12)+'-5'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32)}
export async function provisionTravelPro(db:SupabaseClient,user:User,identity:any){
 const master=await db.from('master_users').select('id').eq('user_id',user.id).maybeSingle();if(master.error||master.data)throw Error('Use uma conta de agência para o acesso integrado.')
 let agencyResult=await db.from('agency_profiles').select('*').eq('user_id',user.id).maybeSingle();if(agencyResult.error)throw Error('Não foi possível consultar a agência.')
 if(!agencyResult.data){const inserted=await db.from('agency_profiles').insert({id:id('travelpro-agency:'+identity.workspaceId),user_id:user.id,agency_name:identity.agency,responsible_name:identity.name,email:identity.email,status:'pending'});if(inserted.error&&inserted.error.code!=='23505')throw Error('Não foi possível criar a agência.');agencyResult=await db.from('agency_profiles').select('*').eq('user_id',user.id).maybeSingle();}
 const agency=agencyResult.data;if(!agency||['suspended','archived'].includes(agency.status))throw Error('Agência indisponível.')
 let path='/agencia';const r=identity.record
 if(r){
  const packageId=id('travelpro-package:'+identity.workspaceId+':'+r.id)
  const existing=await db.from('packages').select('id,agency_id').eq('id',packageId).maybeSingle();if(existing.error)throw Error('Não foi possível consultar o pacote.')
  if(existing.data&&existing.data.agency_id!==agency.id)throw Error('Pacote vinculado a outra agência.')
  if(!existing.data){
   const days=r.start&&r.end?Math.max(1,Math.round((Date.parse(r.end)-Date.parse(r.start))/86400000)+1):null
   const total=Math.max(0,(r.items||[]).reduce((n:number,i:any)=>n+Number(i.qty||0)*Number(i.unit||0),0)-Number(r.discount||0))
   const description='Rascunho importado do TravelPro. Revise preços, condições e conteúdo antes de publicar.\n\n'+(r.items||[]).map((i:any)=>i.name).join('\n')
   const result=await db.from('packages').insert({id:packageId,agency_id:agency.id,title:r.title,destination:r.destination,slug:'travelpro-'+packageId,description,price_from:r.travelers>0?Math.round(total/r.travelers*100)/100:null,duration_days:days,status:'draft'})
   if(result.error&&result.error.code!=='23505')throw Error('Não foi possível importar o pacote.')
  }
  path='/agencia/pacotes/'+packageId+'/editar'
 }
 return {agencyId:agency.id,path}
}
