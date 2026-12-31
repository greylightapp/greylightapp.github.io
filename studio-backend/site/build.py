import base64,sys
URL=sys.argv[1] if len(sys.argv)>1 else 'https://greylightkw.github.io/'
s=open('src.html').read()
f=base64.b64encode(open('/home/claude/fonts/package/files/urbanist-latin-wght-normal.woff2','rb').read()).decode()
w=''.join(f'<path style="--k:{i}" d="{d}"/>' for i,d in enumerate(open('/home/claude/ref/word.txt').read().split('\n')))
open('index.html','w').write(s.replace('@@FONT@@',f).replace('@@WORD@@',w).replace('@@URL@@',URL))

a=open('admin/index.src.html').read();open('admin/index.html','w').write(a.replace('@@FONT@@',f))

a=open('works/index.src.html').read();open('works/index.html','w').write(a.replace('@@FONT@@',f).replace('@@URL@@',URL))
