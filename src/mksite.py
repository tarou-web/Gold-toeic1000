import json,sys,os
t=open('src/template.html',encoding='utf-8').read()
# release build: the original starter deck replaces the 金のフレーズ data (run with "release", or create src/RELEASE)
RELEASE='release' in sys.argv or os.path.exists('src/RELEASE')
d=open('src/data-original.json' if RELEASE else 'src/data.json',encoding='utf-8').read()
deckname='ミーモの基本フレーズ' if RELEASE else '金のフレーズ'
i=t.index('<div class="wrap">')
headpart,bodypart=t[:i],t[i:]
headpart=headpart.replace('<meta name="claude:viewport-fit-sides" content="cover">\n','')
reset="""<style>
:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}
html,body{overflow-x:clip;overscroll-behavior-x:none}html{background:var(--bg,#18181a)}
body{margin:0;-webkit-text-size-adjust:100%;-webkit-tap-highlight-color:transparent}
*{touch-action:manipulation}
img{max-width:100%}[hidden]{display:none!important}
</style>
"""
html=f"""<!doctype html>
<html lang="ja" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<script>
// light mode: dark text on a light status bar (black-translucent always draws white text, so it needs a dark band)
(function(){{try{{var t=(JSON.parse(localStorage.getItem('toeic1000-v1-p')||'{{}}').theme)||'auto';
var dark=t==='dark'||(t==='auto'&&matchMedia('(prefers-color-scheme: dark)').matches);
if(!dark)document.querySelector('meta[name=apple-mobile-web-app-status-bar-style]').setAttribute('content','default');
}}catch(e){{}}}})();
</script>
<meta name="apple-mobile-web-app-title" content="Meemory">
<meta name="theme-color" content="#f3f2f7" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#18181a" media="(prefers-color-scheme: dark)">
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="apple-touch-icon-2.png">
<link rel="icon" href="icon-192-2.png">
{reset}{headpart}</head>
<body>
{bodypart.replace('__DATA__',d).replace('__DECKNAME__',deckname)}
<script>
if('serviceWorker' in navigator){{
  const had=!!navigator.serviceWorker.controller; let reloaded=false;
  // when a newer version takes over, reload once so the update shows immediately
  navigator.serviceWorker.addEventListener('controllerchange',()=>{{if(had&&!reloaded){{reloaded=true;location.reload()}}}});
  window.addEventListener('load',()=>navigator.serviceWorker.register('sw.js',{{updateViaCache:'none'}}).then(r=>r.update()).catch(()=>{{}}));
  // coming back to the app: look for a newer version too (it reloads itself once it takes over)
  document.addEventListener('visibilitychange',()=>{{if(!document.hidden)navigator.serviceWorker.getRegistration().then(r=>r&&r.update()).catch(()=>{{}})}});
}}
</script>
</body>
</html>
"""
open('index.html','w',encoding='utf-8').write(html)
json.dump({"name":"Meemory","short_name":"Meemory","start_url":"./","scope":"./","display":"standalone",
 "background_color":"#18181a","theme_color":"#18181a","lang":"ja","orientation":"portrait",
 "icons":[{"src":"icon-192-2.png","sizes":"192x192","type":"image/png"},{"src":"icon-512-2.png","sizes":"512x512","type":"image/png","purpose":"any maskable"}]},
 open('manifest.webmanifest','w',encoding='utf-8'),ensure_ascii=False,indent=2)
