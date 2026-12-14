"""Build ExamSystem_Template.xlsx (schema + mock data) from make_template.js output. Usage: node make_template.js | python3 make_template.py OUT.xlsx"""
import json, sys
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
data = json.load(sys.stdin)
wb = Workbook(); wb.remove(wb.active)
for name, rows in data.items():
    ws = wb.create_sheet(name)
    for r in rows:
        ws.append(['' if v is None else v for v in r])
    for c in ws[1]:
        c.font = Font(bold=True); c.fill = PatternFill('solid', fgColor='D9E2F3')
    ws.freeze_panes = 'A2'
    for col in ws.columns:
        ws.column_dimensions[col[0].column_letter].width = min(max(len(str(c.value or '')) for c in col) + 2, 50)
wb.save(sys.argv[1])
