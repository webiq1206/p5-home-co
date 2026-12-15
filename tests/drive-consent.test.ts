import test from "node:test";
import assert from "node:assert/strict";
import {beginDrive,driveReturnUri,isDriveReturn,verifyDriveReturn,DRIVE_CALLBACK} from "../app/lib/drive-consent.ts";
import {redirectUriFor} from "../app/lib/google-auth.ts";
import {driveExchangeCode} from "../app/lib/integrations/google-drive.ts";

test("Drive uses the same registered public URI at both Google steps, including behind the Replit proxy",async()=>{
 const req=(path:string)=>new Request("http://0.0.0.0:3000"+path,{headers:{"x-forwarded-host":"p5homeco.com","x-forwarded-proto":"https"}});
 const {url,state}=beginDrive(req("/api/drive/connect"));
 const expected=redirectUriFor(req("/api/auth/google"));
 assert.equal(expected,"https://p5homeco.com/api/auth/google/callback");
 assert.equal(url.searchParams.get("redirect_uri"),expected);
 assert.equal(url.searchParams.get("state"),state);
 assert.ok(isDriveReturn(state));
 assert.ok(!isDriveReturn("regular-user-sign-in"));
 assert.ok(!verifyDriveReturn(state,undefined,2));
 assert.ok(!verifyDriveReturn(state,"1."+state,2));
 assert.ok(!verifyDriveReturn(state,"2."+state+"wrong",2));
 assert.ok(verifyDriveReturn(state,"2."+state,2));
 const result=await driveExchangeCode("fixture",driveReturnUri(req(DRIVE_CALLBACK)),async(_url,init)=>{
   assert.equal(new URLSearchParams(String(init?.body)).get("redirect_uri"),expected);
   return Response.json({refresh_token:"fixture"});
 },{GOOGLE_CLIENT_ID:"client",GOOGLE_CLIENT_SECRET:"test"});
 assert.equal(result.refreshToken,"fixture");
});
