import {redirectUriFor} from "./google-auth.ts";
import {driveAuthorizeUrl} from "./integrations/google-drive.ts";

// Drive and Workspace use the same registered web client. Keep different state
// and distinct cookies so neither request can consume the other operation.
export const DRIVE_COOKIE = "p5_drive_consent";
export const DRIVE_CALLBACK = "/api/auth/google/callback";
export const isDriveReturn = (state:string|null) => !!state && state.startsWith("drive.");
export function driveReturnUri(request:Request) {
  const redirect=redirectUriFor(request);
  const uri=new URL(redirect);
  if(uri.pathname!==DRIVE_CALLBACK||uri.search||uri.hash)throw Error("Check the P5 Google callback configuration.");
  return redirect;
}
export function beginDrive(request:Request) {
  const consent=driveAuthorizeUrl(driveReturnUri(request));
  const url=new URL(consent.url);
  const state="drive."+consent.state;
  url.searchParams.set("state",state);
  url.searchParams.set("login_hint","hello@p5homeco.com");
  return {url,state};
}
export function verifyDriveReturn(returned:string|null,expected:string|undefined,admin:number) {
  return isDriveReturn(returned)&&!!expected&&expected===String(admin)+"."+returned;
}
