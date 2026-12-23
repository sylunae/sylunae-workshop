import fitz
from pathlib import Path
for n in [384,48,32]:
 d=fitz.open('moon.svg')
 p=d[0]
 p.get_pixmap(matrix=fitz.Matrix(n/p.rect.width,n/p.rect.height)).save(f'moon-{n}.png')
