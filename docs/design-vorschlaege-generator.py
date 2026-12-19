import json, sys, os
root = os.path.expanduser('~/hudcanvas/project')

KF = """@keyframes spin{to{transform:rotate(360deg)}}@keyframes spinr{to{transform:rotate(-360deg)}}
@keyframes pulse{0%,100%{transform:scale(1);opacity:.92}50%{transform:scale(1.07);opacity:1}}
@keyframes breathe{0%,100%{transform:scale(.97)}50%{transform:scale(1.03)}}
@keyframes morph{0%,100%{border-radius:42% 58% 55% 45%/48% 42% 58% 52%;transform:rotate(0)}50%{border-radius:58% 42% 45% 55%/55% 60% 40% 45%;transform:rotate(180deg)}}
@keyframes globe{from{transform:rotateX(-18deg) rotateY(0)}to{transform:rotateX(-18deg) rotateY(360deg)}}
@keyframes wave{0%,100%{transform:scaleY(.25)}50%{transform:scaleY(1)}}
@keyframes blink{0%,100%{opacity:1}50%{opacity:.35}}
@keyframes scan{from{transform:translateY(-100%)}to{transform:translateY(100%)}}
@media (prefers-reduced-motion: reduce){*{animation:none!important}}"""

def wave(color, n=28, h=40):
    bars = []
    for i in range(n):
        d = (i * 0.11) % 1.2
        hh = [0.45,0.7,1,0.8,0.55,0.9,0.6][i % 7]
        bars.append(f'<div style="width: 4px; height: {int(h*hh)}px; border-radius: 2px; background: {color}; transform-origin: center; animation: wave 1.1s ease-in-out {d:.2f}s infinite"></div>')
    return '<div aria-hidden="true" style="display: flex; align-items: center; gap: 4px; height: %dpx">%s</div>' % (h, ''.join(bars))

def orb_reactor(c):
    a, b = c['accent'], c['accent2']
    return f'''<div aria-hidden="true" style="position: relative; width: 460px; height: 460px">
<div style="position: absolute; inset: 0; border-radius: 50%; border: 1px dashed {a}55; animation: spin 60s linear infinite"></div>
<div style="position: absolute; inset: 18px; border-radius: 50%; background: repeating-conic-gradient({a}cc 0 4deg, transparent 4deg 9deg); -webkit-mask: radial-gradient(circle, transparent 66%, #000 67%, #000 71%, transparent 72%); mask: radial-gradient(circle, transparent 66%, #000 67%, #000 71%, transparent 72%); animation: spinr 40s linear infinite"></div>
<div style="position: absolute; inset: 52px; border-radius: 50%; border: 3px solid transparent; border-top-color: {a}; border-right-color: {a}88; animation: spin 6s linear infinite; filter: drop-shadow(0 0 8px {a})"></div>
<div style="position: absolute; inset: 70px; border-radius: 50%; border: 2px solid transparent; border-bottom-color: {b}; border-left-color: {b}66; animation: spinr 9s linear infinite"></div>
<div style="position: absolute; inset: 96px; border-radius: 50%; border: 1px solid {a}44"></div>
<div style="position: absolute; inset: 104px; border-radius: 50%; background: repeating-conic-gradient({a}55 0 1deg, transparent 1deg 6deg); -webkit-mask: radial-gradient(circle, transparent 88%, #000 89%); mask: radial-gradient(circle, transparent 88%, #000 89%); animation: spin 25s linear infinite"></div>
<div style="position: absolute; inset: 140px; border-radius: 50%; background: radial-gradient(circle, #ffffff 0%, {a} 22%, {a}66 45%, transparent 70%); box-shadow: 0 0 60px {a}, 0 0 140px {a}88, inset 0 0 40px {a}; animation: pulse 2.6s ease-in-out infinite"></div>
<div style="position: absolute; inset: 186px; border-radius: 50%; border: 2px solid #ffffffcc; box-shadow: 0 0 18px #fff; animation: pulse 2.6s ease-in-out infinite"></div>
</div>'''

def orb_plasma(c):
    a, b, d = c['accent'], c['accent2'], c['accent3']
    return f'''<div aria-hidden="true" style="position: relative; width: 460px; height: 460px">
<div style="position: absolute; inset: 0; border-radius: 50%; background: radial-gradient(circle, {a}2a, transparent 68%); animation: breathe 5s ease-in-out infinite"></div>
<div style="position: absolute; left: 95px; top: 80px; width: 250px; height: 250px; background: {a}; filter: blur(30px); opacity: .7; animation: morph 9s ease-in-out infinite"></div>
<div style="position: absolute; left: 150px; top: 130px; width: 220px; height: 220px; background: {b}; filter: blur(28px); opacity: .55; mix-blend-mode: screen; animation: morph 7s ease-in-out infinite reverse"></div>
<div style="position: absolute; left: 110px; top: 160px; width: 190px; height: 190px; background: {d}; filter: blur(26px); opacity: .5; mix-blend-mode: screen; animation: morph 11s ease-in-out infinite"></div>
<div style="position: absolute; inset: 105px; border-radius: 50%; border: 1px solid #ffffff40; box-shadow: inset 0 0 60px #ffffff1a, 0 0 90px {a}66"></div>
<div style="position: absolute; inset: 200px; border-radius: 50%; background: radial-gradient(circle, #ffffffee, #ffffff55 40%, transparent 70%); filter: blur(3px); animation: pulse 3.2s ease-in-out infinite"></div>
<div style="position: absolute; inset: 40px; border-radius: 50%; border: 1px solid {b}44; animation: breathe 5s ease-in-out infinite"></div>
</div>'''

def orb_globe(c):
    a = c['accent']
    mer = ''.join(f'<div style="position: absolute; inset: 0; border-radius: 50%; border: 1.5px solid {a}aa; transform: rotateY({i*20}deg)"></div>' for i in range(9))
    lat = ''
    for z, s in [(0,340),(70,326),(-70,326),(130,284),(-130,284),(160,214),(-160,214)]:
        o = (340 - s)//2
        lat += f'<div style="position: absolute; left: {o}px; top: {o}px; width: {s}px; height: {s}px; border-radius: 50%; border: 1px solid {a}77; transform: rotateX(90deg) translateZ({z}px)"></div>'
    return f'''<div aria-hidden="true" style="position: relative; width: 460px; height: 460px; perspective: 1100px">
<div style="position: absolute; inset: 0; border-radius: 50%; border: 1px solid {a}33"></div>
<div style="position: absolute; inset: 10px; border-radius: 50%; border: 2px dotted {a}66; animation: spinr 50s linear infinite"></div>
<div style="position: absolute; inset: 60px; border-radius: 50%; background: radial-gradient(circle, {a}44, {a}11 55%, transparent 72%); animation: pulse 3s ease-in-out infinite"></div>
<div style="position: absolute; left: 60px; top: 60px; width: 340px; height: 340px; transform-style: preserve-3d; animation: globe 18s linear infinite">{mer}{lat}</div>
<div style="position: absolute; inset: 205px; border-radius: 50%; background: radial-gradient(circle, #fff, {a} 45%, transparent 75%); box-shadow: 0 0 40px {a}; animation: pulse 1.8s ease-in-out infinite"></div>
</div>'''

def orb_glass(c):
    a = c['accent']
    return f'''<div aria-hidden="true" style="position: relative; width: 460px; height: 460px">
<div style="position: absolute; inset: 0; border-radius: 50%; border: 1px solid #ffffff1f"></div>
<div style="position: absolute; inset: 40px; border-radius: 50%; border: 1px solid #ffffff2a; animation: breathe 6s ease-in-out infinite"></div>
<div style="position: absolute; inset: 80px; border-radius: 50%; border: 1px solid transparent; border-top-color: {a}; animation: spin 14s linear infinite"></div>
<div style="position: absolute; inset: 110px; border-radius: 50%; background: radial-gradient(circle at 35% 30%, #ffffff, #dfe9f5 30%, {a}99 62%, #1a2333 100%); box-shadow: 0 30px 80px {a}55, 0 0 120px {a}44, inset -20px -30px 60px #0b1220aa; animation: breathe 4s ease-in-out infinite"></div>
<div style="position: absolute; left: 165px; top: 140px; width: 70px; height: 40px; border-radius: 50%; background: #ffffffcc; filter: blur(10px)"></div>
</div>'''

ORBS = dict(reactor=orb_reactor, plasma=orb_plasma, globe=orb_globe, glass=orb_glass)

def panel(c, title, body, w='100%'):
    return f'''<section style="width: {w}; box-sizing: border-box; padding: 16px 18px; background: {c['panel']}; border: 1px solid {c['line']}; border-radius: {c['radius']}; {c.get('panelx','')}">
<h2 style="margin: 0 0 10px; font-family: {c['hfont']}; font-size: 12px; font-weight: 600; letter-spacing: 3px; text-transform: uppercase; color: {c['accent']}">{title}</h2>
{body}
</section>'''

def build(c):
    t, m, f = c['text'], c['muted'], c['hfont']
    row = lambda l, r, rs='': f'<div style="display: flex; justify-content: space-between; gap: 12px; font-size: 14px; line-height: 22px"><span style="color: {m}">{l}</span><span style="color: {t}; {rs}">{r}</span></div>'
    clock = f'''<div style="font-family: {f}; font-size: 64px; line-height: 64px; font-weight: 300; color: {t}; letter-spacing: 2px">10:24<span style="font-size: 26px; color: {m}"> :37</span></div>
<div style="margin-top: 6px; font-size: 15px; color: {m}">Samstag, 19. Dezember 2026</div>'''
    weather = f'''<div style="display: flex; align-items: center; gap: 16px">
<svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="{c['accent']}" stroke-width="1.4" aria-hidden="true"><path d="M7 18h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.6 1.6A3.2 3.2 0 0 0 7 18z"/></svg>
<div><div style="font-family: {f}; font-size: 40px; line-height: 44px; color: {t}">3°</div><div style="font-size: 13px; color: {m}">Bewölkt · Wohnort</div></div></div>
<div style="display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-top: 12px; font-size: 12px; color: {m}; text-align: center">
<div>So<br><span style="color: {t}">4°</span></div><div>Mo<br><span style="color: {t}">6°</span></div><div>Di<br><span style="color: {t}">2°</span></div><div>Mi<br><span style="color: {t}">1°</span></div></div>'''
    cal = ''.join(f'''<div style="display: flex; gap: 12px; padding: 7px 0; border-top: 1px solid {c['line']}"><span style="width: 78px; flex-shrink: 0; font-family: {f}; font-size: 13px; color: {c['accent']}">{tm}</span><span style="font-size: 14px; color: {t}">{ev}</span></div>''' for tm, ev in [('Heute','Termin aus iPhone-Kalender'),('Mo 08:00','Schule: Mathe-Klausur'),('Di 16:30','Termin aus iPhone-Kalender')])
    btc = f'''<div style="display: flex; align-items: baseline; gap: 10px"><span style="font-family: {f}; font-size: 34px; color: {t}">€ 00.000</span><span style="font-size: 14px; color: {c['up']}">▲ 0,0 %</span></div>
<svg width="100%" height="56" viewBox="0 0 300 56" preserveAspectRatio="none" role="img" aria-label="Beispiel-Kursverlauf 24 Stunden" style="display: block; margin-top: 8px"><polyline fill="none" stroke="{c['accent']}" stroke-width="2" points="0,40 20,38 40,42 60,30 80,33 100,26 120,29 140,20 160,24 180,16 200,22 220,14 240,18 260,10 280,13 300,6"/></svg>
<div style="font-size: 12px; color: {m}">Platzhalter · Live-Kurs folgt</div>'''
    news = ''.join(f'''<div style="padding: 8px 0; border-top: 1px solid {c['line']}"><div style="font-size: 11px; letter-spacing: 1px; color: {c['accent']}">{src}</div><div style="font-size: 14px; line-height: 20px; color: {t}">{h}</div></div>''' for src, h in [('DPA · 10:12','Schlagzeile der neuesten Meldung erscheint hier'),('DPA · 09:58','Zweite Meldung, gekürzt auf zwei Zeilen Länge für schnelles Lesen'),('DPA · 09:40','Dritte Meldung aus dem Nachrichtenfeed')])
    school = f'''{row('Nächstes Fach','Mathematik')}{row('Lernziel','Quadratische Funktionen')}
<div style="margin-top: 10px; height: 6px; border-radius: 3px; background: {c['line']}"><div style="width: 62%; height: 6px; border-radius: 3px; background: {c['accent']}"></div></div>
<div style="margin-top: 6px; font-size: 12px; color: {m}">62 % vorbereitet · 2 Lernvideos vorgeschlagen</div>'''
    sysp = f'''{row('GPU','42 %')}{row('CPU','18 %')}{row('RAM','7,9 / 32 GB')}{row('Netz','online', 'color: ' + c['up'])}'''
    orb = ORBS[c['orb']](c)
    deco = c.get('deco', '')
    html = f'''<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<title>{c['title']}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?{c['fonts']}&amp;display=swap" rel="stylesheet">
<style>
body{{margin:0}}
{KF}
</style>
</helmet>
<div style="position: relative; width: 1440px; height: 900px; overflow: hidden; box-sizing: border-box; background: {c['bg']}; font-family: {c['bfont']}; color: {t}">
{deco}
<header style="position: absolute; left: 40px; right: 40px; top: 28px; display: flex; justify-content: space-between; align-items: center">
<div style="font-family: {f}; font-size: 18px; letter-spacing: 8px; color: {c['accent']}">J.A.R.V.I.S.</div>
<div style="display: flex; align-items: center; gap: 10px; font-size: 13px; letter-spacing: 2px; color: {m}"><span style="width: 8px; height: 8px; border-radius: 50%; background: {c['up']}; animation: blink 2s ease-in-out infinite"></span>ALLE SYSTEME BEREIT</div>
<div style="font-size: 12px; letter-spacing: 1px; color: {m}">Vorschau · Beispieldaten</div>
</header>
<div style="position: absolute; left: 40px; top: 90px; width: 340px; display: flex; flex-direction: column; gap: 16px">
<div style="padding: 4px 2px 6px">{clock}</div>
{panel(c, 'Wetter', weather)}
{panel(c, 'Kalender', cal)}
{panel(c, 'Schule', school)}
</div>
<div style="position: absolute; right: 40px; top: 90px; width: 340px; display: flex; flex-direction: column; gap: 16px">
{panel(c, 'Bitcoin · BTC/EUR', btc)}
{panel(c, 'Nachrichten', news)}
{panel(c, 'System', sysp)}
</div>
<div style="position: absolute; left: 490px; top: 150px">{orb}</div>
<div style="position: absolute; left: 470px; width: 500px; top: 650px; display: flex; flex-direction: column; align-items: center; gap: 14px">
{wave(c['accent'])}
<div style="font-size: 13px; letter-spacing: 3px; color: {c['accent']}">ICH HÖRE ZU …</div>
<p style="margin: 0; text-align: center; font-size: 18px; line-height: 26px; color: {t}">„Jarvis, zeig mir ein Video zu quadratischen Funktionen.“</p>
</div>
<footer style="position: absolute; left: 40px; right: 40px; bottom: 24px; display: flex; justify-content: center; gap: 28px; font-size: 12px; letter-spacing: 2px; color: {m}">
<span>F11 VOLLBILD</span><span>STRG+LEERTASTE SPRECHEN</span><span>STRG+Q BEENDEN</span></footer>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":1440,"height":900}}}}'>
class Component extends DCLogic {{
renderVals() {{
return {{}};
}}
}}
</script>
</body>
</html>
'''
    return html

grid = lambda col: f'<div aria-hidden="true" style="position: absolute; inset: 0; background-image: linear-gradient({col} 1px, transparent 1px), linear-gradient(90deg, {col} 1px, transparent 1px); background-size: 48px 48px; opacity: .5"></div>'

THEMES = {
 'Main': dict(title='Variante A: Arc Reactor', orb='reactor', accent='#3fd8ff', accent2='#7ff3ff', text='#e6f9ff', muted='#8fb3c4', up='#5cf2a6',
   bg='radial-gradient(circle at 50% 45%, #06283a 0%, #031420 45%, #01070d 100%)', panel='#06202e99', line='#3fd8ff33', radius='4px',
   panelx='box-shadow: 0 0 24px #3fd8ff14 inset; clip-path: polygon(0 0, calc(100% - 16px) 0, 100% 16px, 100% 100%, 16px 100%, 0 calc(100% - 16px))',
   hfont="'Orbitron', sans-serif", bfont="'Rajdhani', sans-serif", fonts='family=Orbitron:wght@400;600&amp;family=Rajdhani:wght@400;500;600', deco=grid('#3fd8ff10')),
 'Plasma': dict(title='Variante B: Plasma', orb='plasma', accent='#9b7bff', accent2='#2fd4ff', accent3='#ff4fd8', text='#f1ecff', muted='#a69fc4', up='#57e3b0',
   bg='radial-gradient(circle at 50% 45%, #1a1038 0%, #0b0820 50%, #04030c 100%)', panel='#ffffff0d', line='#ffffff1f', radius='18px',
   panelx='backdrop-filter: blur(14px)', hfont="'Exo 2', sans-serif", bfont="'Exo 2', sans-serif", fonts='family=Exo+2:wght@300;400;600'),
 'Holo-Globus': dict(title='Variante C: Holo-Globus', orb='globe', accent='#ffb347', text='#fff3e0', muted='#c9a982', up='#9be36b',
   bg='radial-gradient(circle at 50% 45%, #2a1606 0%, #120a03 50%, #060301 100%)', panel='#2a160699', line='#ffb34733', radius='2px',
   panelx='border-left: 3px solid #ffb347', hfont="'Share Tech Mono', monospace", bfont="'Rajdhani', sans-serif", fonts='family=Share+Tech+Mono&amp;family=Rajdhani:wght@400;500;600', deco=grid('#ffb3470d')),
 'Glas': dict(title='Variante D: Minimal Glas', orb='glass', accent='#8fb8ff', text='#eef3fa', muted='#9aa8bb', up='#7ee0b5',
   bg='linear-gradient(160deg, #141b27 0%, #0b1019 60%, #070a10 100%)', panel='#ffffff0f', line='#ffffff1c', radius='22px',
   panelx='backdrop-filter: blur(20px); box-shadow: 0 10px 30px #00000055', hfont="'Inter', sans-serif", bfont="'Inter', sans-serif", fonts='family=Inter:wght@300;400;600'),
}
for name, c in THEMES.items():
    open(f'{root}/{name}.dc.html','w').write(build(c))
    print(name, len(build(c)))
