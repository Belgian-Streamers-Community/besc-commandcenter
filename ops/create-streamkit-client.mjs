// Streamkit fase 1 — lokale voorbereiding van één kit-sleutel. Registreert niets en wijzigt geen servertoegang.
import {randomBytes,createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
const arg=name=>{const i=process.argv.indexOf(name);if(i<0||!process.argv[i+1])throw Error('missing_argument');return process.argv[i+1];};
const SCOPES=['streamkit:status:write','streamkit:settings:read','streamkit:commands:receive'];
if(!process.argv.includes('--create'))console.log('Voorbereiding: --create --id <client> --org <uuid> --kit <uuid> --expires <UTC> --output-prefix <nieuw-pad> [--scopes status,settings,commands]. Maakt alleen lokale private bestanden; registreert niets.');
else try{
 const id=arg('--id'),organizationId=arg('--org'),kitId=arg('--kit'),expiresAt=arg('--expires'),prefix=arg('--output-prefix');
 const wanted=process.argv.includes('--scopes')?arg('--scopes').split(',').map(s=>'streamkit:'+({status:'status:write',settings:'settings:read',commands:'commands:receive'}[s.trim()]??'?')):SCOPES;
 const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
 if(!/^[a-z0-9-]{3,64}$/.test(id)||!uuid.test(organizationId)||!uuid.test(kitId)||!Number.isFinite(Date.parse(expiresAt))||Date.parse(expiresAt)<=Date.now()||!wanted.length||wanted.some(s=>!SCOPES.includes(s)))throw Error('invalid_arguments');
 const token='bsk_'+id+'.'+randomBytes(32).toString('base64url'),client={id,keyHash:createHash('sha256').update(token).digest('hex'),organizationId,kitId,scopes:[...new Set(wanted)],expiresAt:new Date(expiresAt).toISOString(),revoked:false};
 await writeFile(prefix+'.private.env','BESC_STREAMKIT_KEY='+token+'\n',{flag:'wx',mode:0o600});
 await writeFile(prefix+'.registry.json',JSON.stringify(client,null,2)+'\n',{flag:'wx',mode:0o600});
 console.log('Lokale kit-sleutel en registervoorstel voorbereid; geen live toegang toegekend. Bewaar beide bestanden afgeschermd, buiten chat en Git.');
}catch{console.error('Voorbereiding gestopt. Controleer argumenten, vervaldatum en nieuwe bestandsnamen; er is niets op een server gewijzigd.');process.exitCode=1;}
