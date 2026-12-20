"""Generate synthetic documents and exact labels. Run in a fresh disposable directory."""
from pathlib import Path
import json
import subprocess
import sys
from pypdf import PdfReader, PdfWriter
from reportlab.pdfgen.canvas import Canvas

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=False)
records = [
    ("DR", "20.25", "979.75", "UPI/DR/234567890111/Swiggy"),
    ("CR", "350.00", "1,329.75", "NEFT/ABC LTD/SALARY"),
    ("DR", "75.50", "1,254.25", "POS/AMAZON PAY/REF123"),
    ("DR", "24.25", "1,230.00", "UPI/DR/234567890222/Rahul"),
    ("DR", "100.00", "1,130.00", "ATM WITHDRAWAL"),
    ("CR", "50.00", "1,180.00", "IMPS/234567890333/REFUND"),
    ("DR", "80.00", "1,100.00", "NACH/ABC FINANCE/REF999"),
    ("DR", "25.00", "1,075.00", "UPI/DR/234567890444/Rahul"),
]
labels = [[f"2024-01-{i:02}", "CREDIT" if r[0] == "CR" else "DEBIT", r[1]+"00"]
          for i,r in enumerate(records,1)]

def vector(page):
    path = out / f"vector{page}.pdf"
    c = Canvas(str(path), pagesize=(595,842))
    header = 424 if page == 1 else 36
    def text(x,y,s):
        c.setFillGray(0.15)
        c.setFont("Helvetica", 7)
        c.drawString(x,842-y,s)
    if page == 1:
        for y, key, val in [(350,"Currency","INR"),(386,"Opening Balance","1,000.00"),(404,"Closing Balance","1,075.00")]:
            text(70, y, key)
            text(250, y, val)
    c.setLineWidth(0.5)
    c.setStrokeGray(0.55)
    for x in [26,47.5,98,145,238,289,433,458.5,512,570]:
        c.line(x,842-header,x,842-header-102)
    for y in [header]+[header+30+18*i for i in range(5)]:
        c.line(26,842-y,570,842-y)
    for x,title in [(29,"No."),(50,"ID"),(101,"Value Date"),(148,"Txn Posted Date"),(241,"Cheque No."),
                    (292,"Description"),(436,"Cr/Dr"),(461,"Amount"),(515,"Balance")]:
        text(x,header+21,title)
    for i in range(4):
        j = 4*(page-1)+i
        date = f"{j+1:02}/01/2024"
        direction,amount,balance,desc = records[j]
        for x,value in [(29,str(j+1)),(50,"S"+str(12000000+j)),(101,date),(148,date),(241,"-"),
                        (292,desc),(436,direction),(478,amount),(528,balance)]:
            text(x,header+40+i*18,value)
    c.save()
    return path

def raster(path, dpi):
    prefix = out / (path.stem+str(dpi))
    subprocess.run(["pdftoppm","-singlefile","-png","-r",str(dpi),str(path),str(prefix)],check=True)
    c = Canvas(str(prefix)+".pdf",pagesize=(595,842))
    c.drawImage(str(prefix)+".png",0,0,595,842)
    c.save()
    return Path(str(prefix)+".pdf")

a,b = vector(1),vector(2)
x,y = raster(a,288),raster(b,288)
cases = {"digital":[a,b], "scan":[x,y], "mixed":[a,y], "encrypted":[a,b], "rotated":[x,y],
         "low":[raster(a,90),raster(b,90)]}
for name, pair in cases.items():
    w = PdfWriter()
    for path in pair:
        page = PdfReader(path).pages[0]
        if name == "rotated":
            page.rotate(180)
        w.add_page(page)
    if name == "encrypted":
        w.encrypt("fixture-only")
    w.write(out / (name+".pdf"))
(out / "labels.json").write_text(json.dumps(labels))
