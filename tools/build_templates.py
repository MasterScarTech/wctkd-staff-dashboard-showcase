#!/usr/bin/env python3
"""Build the schedule upload templates.

PUBLIC (site/schedule-template.csv/.xlsx): HEADER ONLY. No staff names or shift times are ever
published (security item #1); admins can download the live schedule from the app instead
(Schedule > Upload template > Current schedule (.csv)).

TEST FIXTURES (tests/fixtures/schedule-full.csv/.xlsx): the full Aug 3, 2026 roster from
site/js/mock-seed.js (test-only, never deployed), used by tests/e2e_test.py.
Example date-change rows live on the Instructions sheet, never in the data."""
import csv, re, os
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.worksheet.datavalidation import DataValidation

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
seed = open(os.path.join(ROOT, 'site', 'js', 'mock-seed.js')).read()
rows = re.findall(r"\['(Inverness|Hoover)', '([^']+)', (\d), '(\d\d:\d\d)', '(\d\d:\d\d)'\]", seed)
assert len(rows) == 39, len(rows)
DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

def ampm(t):
    h, m = map(int, t.split(':'))
    return f"{(h % 12) or 12}:{m:02d} {'PM' if h >= 12 else 'AM'}"

HEAD = ['Date', 'Day of Week', 'School', 'Staff Name', 'Shift Start', 'Shift End', 'Role', 'Action']
FULL = [['', DAYS[int(d)], sch, name, ampm(a), ampm(b), '', ''] for sch, name, d, a, b in rows]
FIX = os.path.join(ROOT, 'tests', 'fixtures'); os.makedirs(FIX, exist_ok=True)


def build(data, csv_path, xlsx_path, prefilled):
    with open(csv_path, 'w', newline='') as f:
        w = csv.writer(f); w.writerow(HEAD); w.writerows(data)
    build_xlsx(data, xlsx_path, prefilled)


def build_xlsx(data, xlsx_path, prefilled):
    RED, BLUE, CHAR, WHITE = 'D03040', '20C0F0', '2A2E33', 'FFFFFF'
    wb = Workbook()
    ws = wb.active; ws.title = 'Schedule'
    ws.append(HEAD)
    thin = Side(style='thin', color='E1E5EA')
    for c in ws[1]:
        c.font = Font(bold=True, color=WHITE, name='Calibri', size=11)
        c.fill = PatternFill('solid', fgColor=CHAR)
        c.alignment = Alignment(horizontal='center', vertical='center')
    for r in data:
        ws.append(r)
    for row in ws.iter_rows(min_row=2, max_row=ws.max_row):
        for c in row:
            c.border = Border(bottom=thin)
            c.number_format = '@'  # keep times/dates as typed text
        sch = row[2].value
        row[2].font = Font(bold=True, color=RED if sch == 'Inverness' else '0A7EA4')
    # extra blank rows formatted as text
    for r in range(ws.max_row + 1, ws.max_row + 41):
        for col in range(1, 9):
            ws.cell(r, col).number_format = '@'
    for col, wdt in zip('ABCDEFGH', [13, 14, 12, 18, 12, 12, 18, 10]):
        ws.column_dimensions[col].width = wdt
    ws.freeze_panes = 'A2'
    ws.row_dimensions[1].height = 22
    dv_s = DataValidation(type='list', formula1='"Inverness,Hoover"', allow_blank=True); ws.add_data_validation(dv_s); dv_s.add('C2:C500')
    dv_d = DataValidation(type='list', formula1='"Monday,Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday"', allow_blank=True); ws.add_data_validation(dv_d); dv_d.add('B2:B500')
    dv_a = DataValidation(type='list', formula1='"Add,Off"', allow_blank=True); ws.add_data_validation(dv_a); dv_a.add('H2:H500')

    ins = wb.create_sheet('Instructions')
    lines = [
        ('World Class Staff — Schedule upload template', 'title'),
        (('Pre-filled with the current Assistant Instructor schedule (effective Aug 3, 2026).' if prefilled else 'Blank template: add one row per shift. To start from the live schedule instead, use Schedule › Upload template › Current schedule (.csv).') + ' Edit it, save, and upload on Schedule › Upload template.', ''),
        ('', ''),
        ('Column', 'head'),
        ('Date — leave BLANK for a weekly (recurring) shift. Fill in (YYYY-MM-DD or MM/DD/YYYY) for a one-day change.', ''),
        ('Day of Week — Monday … Sunday. Required when Date is blank.', ''),
        ('School — Inverness or Hoover.', ''),
        ('Staff Name — must match the Staff tab exactly (e.g. "A. Sample"). Unknown names are flagged in the preview.', ''),
        ('Shift Start / Shift End — e.g. 3:30 PM, 8:00 AM, or 15:30.', ''),
        ('Role — optional (e.g. Front desk, Floor assistant).', ''),
        ('Action — blank or Add = working. Off = NOT working that date (needs a Date). Use for vacations and swaps.', ''),
        ('', ''),
        ('When you upload', 'head'),
        ('You choose: Replace the weekly schedule for the schools in the file (with an "Effective from" date so past days keep the old schedule), or Add to it.', ''),
        ('Dated rows are saved as date changes and never alter the weekly schedule.', ''),
        ('Nothing changes until you review the preview and press Apply.', ''),
        ('', ''),
        ('EXAMPLES ONLY — do not copy these into the Schedule sheet as-is', 'head'),
        ('Date | Day of Week | School | Staff Name | Shift Start | Shift End | Role | Action', 'mono'),
        ('2026-10-17 |  | Inverness | A. Sample | 8:00 AM | 1:00 PM | Example: extra Saturday | Add', 'mono'),
        ('2026-10-19 |  | Hoover | B. Example |  |  | Example: vacation day | Off', 'mono'),
    ]
    for i, (t, kind) in enumerate(lines, 1):
        c = ins.cell(i, 1, t)
        if kind == 'title': c.font = Font(bold=True, size=14, color=RED)
        elif kind == 'head': c.font = Font(bold=True, size=11, color=CHAR)
        elif kind == 'mono': c.font = Font(name='Consolas', size=10, color='5B636C')
        c.alignment = Alignment(wrap_text=True, vertical='top')
    ins.column_dimensions['A'].width = 120
    wb.save(xlsx_path)


build([], os.path.join(ROOT, 'site', 'schedule-template.csv'), os.path.join(ROOT, 'site', 'schedule-template.xlsx'), False)
build(FULL, os.path.join(FIX, 'schedule-full.csv'), os.path.join(FIX, 'schedule-full.xlsx'), True)
print('wrote header-only site templates and', len(FULL), 'fixture rows')
