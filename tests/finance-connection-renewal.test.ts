import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {randomBytes} from "node:crypto";
import {PGlite} from "@electric-sql/pglite";
import {encryptSecret,decryptSecret} from "../app/lib/finance/crypto.ts";
import {existingProjectsAccess,getFreshAccessToken,projectRead} from "../app/lib/finance/qbo/oauth.ts";
import {qboRequest} from "../app/lib/finance/qbo/client.ts";
import {setProjectAccess} from "../app/lib/finance/qbo/project-directory.ts";
import {retryPendingDrive} from "../app/lib/portal/drive-check.ts";
import {portalRoot} from "../app/lib/portal/files.ts";
import {openDrive} from "../app/lib/scopes/drive.ts";
import {driveGet,driveCreateFolder,DRIVE_FOLDER_MIME} from "../app/lib/integrations/google-drive.ts";

test("only one Intuit renewal, no grant regression, temporary Drive failures and private folder recovery",async()=>{
 const db=new PGlite(),prev=globalThis.__p5Pool,send=globalThis.fetch;
 const settings={DATABASE_URL:"postgres://isolated",QBO_TOKEN_KEY:randomBytes(32).toString("base64"),QBO_CLIENT_ID:"sample",
   QBO_CLIENT_SECRET:"fixture",P5_DRIVE_CLIENT_FOLDERS:"on",GOOGLE_CLIENT_ID:"sample",GOOGLE_CLIENT_SECRET:"fixture"};
 const prior=Object.fromEntries(Object.keys(settings).map(k=>[k,process.env[k]]));
 try{
   Object.assign(process.env,settings);
   const pool={query:(sql:string,args?:unknown[])=>db.query(sql,args),connect:async()=>({...pool,release(){}})};
   globalThis.__p5Pool=pool as unknown as typeof prev;
   const migration=(name:string)=>readFileSync(new URL("../migrations/"+name+".sql",import.meta.url),"utf8");
   for(const name of ["001_init","003_finance","006_lender_draws","009_assets_subcontracts","034_finance_dashboard","037_drive_verification"])await db.exec(migration(name));
   await db.exec(migration("033_drive_client_folders").split("CREATE TABLE IF NOT EXISTS scope_drive_folder")[0]);
   await db.exec("INSERT INTO app_user(email,full_name,role) VALUES ('a@example.invalid','Test','administrator')");
   await db.query("INSERT INTO qbo_connection(realm_id,access_cipher,refresh_cipher,access_expires_at,refresh_expires_at) VALUES ('test',$1,$2,now(),now()+interval '2 days')",[encryptSecret("initial"),encryptSecret("refresh0")]);
   assert.equal(await existingProjectsAccess(),false);
   await setProjectAccess("test",true);
   assert.equal(await existingProjectsAccess(),true);
   let calls=0,reads=0,writes=0,fail=false;
   globalThis.fetch=async(input,opts)=>{
     const url=new URL(String(input));
     if(url.pathname.includes("openid_configuration"))return Response.json({authorization_endpoint:"https://test.invalid/auth",token_endpoint:"https://test.invalid/token"});
     if(url.hostname==="test.invalid"){
        assert.equal(new URLSearchParams(String(opts?.body)).get("refresh_token"),"refresh"+calls);
        if(fail)return Response.json({error:"invalid_grant",description:"untrusted fixture"},{status:400});
        calls++;
        return Response.json({access_token:"access"+calls,refresh_token:"refresh"+calls,expires_in:3600,x_refresh_token_expires_in:8640000});
     }
     if(opts?.method==="POST") {writes++;return Response.json({},{status:401})}
     return ++reads===1?Response.json({},{status:401}):Response.json({ok:true});
   };
   const all=await Promise.all(Array.from({length:12},()=>getFreshAccessToken()));
   assert.equal(calls,1);assert.ok(all.every(x=>x?.accessToken==="access1"));
   assert.deepEqual(await qboRequest("/query"),{ok:true});assert.equal(reads,2);assert.equal(calls,2);
   assert.equal((await getFreshAccessToken(all[0]!))?.accessToken,"access2");
   assert.equal(calls,2);
   await assert.rejects(qboRequest("/write",{method:"POST"}),/401/);assert.equal(writes,1);
   const session=await getFreshAccessToken();
   const response=await projectRead(session!,async t=>Response.json({},{status:t==="access3"?200:401}));
   assert.equal(response.status,200);assert.equal(calls,3);
   fail=true;
   await assert.rejects(getFreshAccessToken(session!),/Reconnect/);
   const stored=await db.query<{refresh_cipher:string}>("SELECT refresh_cipher FROM qbo_connection");
   assert.equal(decryptSecret(stored.rows[0].refresh_cipher),"refresh3");
   assert.equal(await existingProjectsAccess(),true);
   let state="disabled",tokens=0,attempts=0;
   globalThis.fetch=async(input,opts)=>{
     const url=new URL(String(input));
     if(url.hostname==="oauth2.googleapis.com")return Response.json({access_token:"test"+(++tokens),expires_in:3600});
     assert.equal(url.hostname,"www.googleapis.com");
     if(opts?.method==="POST"){attempts++;return Response.json({},{status:401})}
     if(state==="disabled")return Response.json({error:{details:[{reason:"SERVICE_DISABLED"}]}},{status:403});
     if(state==="expired"){state="ok";return Response.json({},{status:401})}
     return Response.json({id:portalRoot,mimeType:DRIVE_FOLDER_MIME,ownedByMe:true,shared:false,capabilities:{canAddChildren:true}});
   };
   const grant=encryptSecret("test approval");
   await db.query("INSERT INTO drive_verification VALUES (1,$1,now()+interval '30 minutes','api-disabled')",[grant]);
   assert.equal(await retryPendingDrive(),"api-disabled");
   assert.equal((await db.query("SELECT 1 FROM drive_connection")).rows.length,0);
   await db.exec("UPDATE app_user SET is_active=false");
   state="ok";assert.equal(await retryPendingDrive(),"idle");
   await db.exec("UPDATE app_user SET is_active=true");
   assert.equal(await retryPendingDrive(),"connected");assert.equal(await retryPendingDrive(),"idle");
   assert.equal((await db.query("SELECT 1 FROM drive_verification")).rows.length,0);
   const before=tokens;
   const handles=await Promise.all(Array.from({length:10},()=>openDrive()));
   assert.equal(tokens,before+1);
   state="expired";
   assert.equal((await driveGet(handles[0]!,portalRoot))?.id,portalRoot);
   assert.equal(tokens,before+2);
   await assert.rejects(driveCreateFolder(handles[0]!,portalRoot,"example",{}));
   assert.equal(attempts,1);
   await db.query("UPDATE drive_connection SET refresh_cipher=$1",[encryptSecret("replacement")]);
   await assert.rejects(handles[0]!.renew!("test"),/changed/);
 }finally{
  globalThis.fetch=send;globalThis.__p5Pool=prev;
  for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v}
  await db.close();
 }
});
