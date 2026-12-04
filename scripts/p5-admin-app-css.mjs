// The estimator setup screens are shared with the brand sites, and are built
// from the admin app blocks (`app-*`) that only this site's admin stylesheet
// defines. This writes those blocks, and nothing else, as one stylesheet a
// brand site loads beside the shared page:
//   node scripts/p5-admin-app-css.mjs <brand repo>
// It writes <brand repo>/app/admin/p5-estimators/app-screens.css. Run it again
// whenever an `app-*` rule changes here.
import {readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');

/** Top-level statements of a stylesheet: [prelude, body] pairs, comments dropped. */
function statements(css){
  const out=[];let depth=0,start=0,open=-1;
  for(let i=0;i<css.length;i++){
    if(css[i]==='{'){if(depth===0)open=i;depth++;}
    else if(css[i]==='}'){depth--;if(depth===0){out.push([css.slice(start,open).trim(),css.slice(open+1,i)]);start=i+1;}}
  }
  return out;
}
export function appScreensCss(){
  const css=readFileSync(path.join(root,'app/admin/admin.css'),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
  const wanted=prelude=>/\.app-/.test(prelude);
  const lines=[];
  for(const [prelude,body] of statements(css)){
    if(prelude.startsWith('@media')||prelude.startsWith('@supports')){
      const inner=statements(body).filter(([p])=>wanted(p)).map(([p,b])=>`  ${p.replace(/\s+/g,' ')} {${b.replace(/\s+/g,' ')}}`);
      if(inner.length)lines.push(`${prelude} {\n${inner.join('\n')}\n}`);
    }else if(prelude.startsWith('@keyframes')&&/app-/.test(prelude))lines.push(`${prelude} {${body.replace(/\s+/g,' ')}}`);
    else if(wanted(prelude))lines.push(`${prelude.replace(/\s+/g,' ')} {${body.replace(/\s+/g,' ')}}`);
  }
  return lines.join('\n')+'\n';
}
/** What a brand site has no admin shell to supply: the colours, the type and the plain elements. */
export const BRAND_FRAME=`/* Written by p5-home-co scripts/p5-admin-app-css.mjs. Do not edit here: change
   the app blocks in p5-home-co app/admin/admin.css and run that script again. */
.admin-body.p5-admin-app {
  --ink: #383837; --ink-2: #343934; --paper: #fbfaf6; --bone: #f1ede4; --line: rgba(32, 35, 31, 0.15); --sage: #7a9184; --moss: #383837;
  --app-bar-h: 0px; --app-tab-h: 0px; --app-radius: 16px; --app-radius-sm: 12px;
  --app-shadow: 0 1px 2px rgba(32, 35, 31, .05), 0 6px 20px rgba(32, 35, 31, .06);
  --app-good: #2f6b4a; --app-good-bg: #e7f1ea; --app-bad: #9a2f2f; --app-bad-bg: #fbeeee; --font-display: Georgia, "Times New Roman", serif;
  min-height: 100vh; padding: 16px 14px 48px; background: var(--bone); color: var(--ink);
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; font-size: 16px; line-height: 1.45;
}
.admin-body.p5-admin-app *, .admin-body.p5-admin-app *::before, .admin-body.p5-admin-app *::after { box-sizing: border-box; }
.admin-body.p5-admin-app main { max-width: 760px; margin: 0 auto; padding: 0; }
.admin-body.p5-admin-app :where(h1, h2, h3, h4) { margin: 0; color: var(--ink); }
.admin-body.p5-admin-app a { color: inherit; }
.admin-body.p5-admin-app .app-tabs, .admin-body.p5-admin-app .app-savebar { position: static; }
`;
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const target=process.argv[2];if(!target){console.error('Usage: node scripts/p5-admin-app-css.mjs <brand repo>');process.exit(1);}
  const file=path.join(path.resolve(target),'app/admin/p5-estimators/app-screens.css');
  writeFileSync(file,BRAND_FRAME+appScreensCss());console.log('wrote',file);
}
