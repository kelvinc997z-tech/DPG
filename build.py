import re,base64,pathlib
P=pathlib.Path
def embed(m):
 f=P('assets')/m[1]
 mime={'svg':'image/svg+xml','png':'image/png','woff2':'font/woff2'}[f.suffix[1:]]
 return 'data:'+mime+';base64,'+base64.b64encode(f.read_bytes()).decode()
s=P('source.html').read_text()
s=s.replace('/*styles*/',P('style.css').read_text()).replace('/*code*/',P('app.js').read_text())
for icon in P("assets").glob("*.svg"):
 s=s.replace(f'<i data-i="{icon.stem}"></i>',icon.read_text())
P('index.html').write_text(re.sub(r'assets/([\w.-]+)',embed,s))
