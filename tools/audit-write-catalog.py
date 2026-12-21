#!/usr/bin/env python3
"""Read-only inventory of write candidates from local vendor XML, not an enable list."""
import argparse
import collections
import json
import pathlib
import re
import subprocess
import generate as g

ROOT = pathlib.Path(__file__).resolve().parents[1]
TEMPLATES = (190000, 220000, 270000, 40000, 340000, 360000)
# Candidate investigation only. Never used by the adapter to authorize writes.
COMFORT_REVIEW = {
    (220000, 220021): 'Room influence factor',
    (220000, 220022): 'Outdoor temperature averaging period',
    (220000, 220117): 'Local BM-2 room sensor adjustment',
}
def reference_routes():
    code = "JSON.stringify(['ism','bm','cha','mm','direct','mixer'].map(k=>require('./lib/address-map').ruleFor(k)))"
    rules = json.loads(subprocess.check_output(
        ['node', '-p', code], cwd=ROOT, text=True, timeout=30
    ))
    return {r['templateId']: (hex(r['read']), hex(r['write'])) for r in rules}

def expert_flag(refs):
    # ParameterReference.cs defaults ExpertOnly to true even if the XML omits it.
    flags = [r.get('ExpertOnly') for r in refs]
    if any(v is None or v.lower() in ('true','1') for v in flags):
        effective = 'true'
    elif all(v.lower() in ('false','0') for v in flags):
        effective = 'false'
    else:
        effective = 'unknown'
    source = ('default' if all(v is None for v in flags) else
              'mixed' if None in flags or len(set(flags)) > 1 else 'explicit')
    return effective, source

def telegram_key(row):
    # Same reference write address + same info number is a potential collision,
    # even across BM-2 / direct circuit templates or read-only descriptors.
    # This is not a claim that the descriptors are interchangeable.
    number = row.get('telegram','')
    if not row.get('referenceWriteBus') or not re.fullmatch(r'[0-9]+|0[xX][0-9a-fA-F]+',number):
        return None
    n = int(number,16 if number.lower().startswith('0x') else 10)
    if not 0 <= n <= 65535:
        return None
    return row['referenceWriteBus'], n


def known_profiles():
    code = "JSON.stringify(require('./lib/write-control').CATALOG.map(d=>({templateId:d.c.base,parameterId:d.parameterId,command:d.command})))"
    profiles = json.loads(subprocess.check_output(
        ['node', '-p', code], cwd=ROOT, text=True, timeout=30
    ))
    return {(p['templateId'], p['parameterId']): p['command'] for p in profiles}

def audit(devs, params, convs, known):
    rows = []
    routes = reference_routes()
    for template_id in TEMPLATES:
        dev = devs.get(template_id)
        if dev is None:
            rows.append({'templateId': template_id, 'status': 'template-missing'})
            continue
        seen = set()
        for ref in dev.iter():
            if g.tag(ref) != 'ParameterReference' or 'PTID' not in ref.attrib:
                continue
            ptid = int(ref.attrib['PTID'])
            if ptid in seen:
                continue
            # Conflicting references are not treated as explicit non-expert.
            refs = [r for r in dev.iter() if g.tag(r) == 'ParameterReference'
                    and r.get('PTID') == str(ptid)]
            expert, expert_source = expert_flag(refs)
            seen.add(ptid)
            p, c = params.get(ptid), convs.get(ptid)
            command = known.get((template_id, ptid))
            readonly = g.child(p, 'ReadOnlyConditionId') if p is not None else ''
            if readonly.lower() == 'true':
                status = 'read-only'
            elif p is None or c is None:
                status = 'missing-definition'
            elif readonly.lower() != 'false':
                status = 'conditional-or-unknown-readonly'
            elif command:
                status = 'implemented-profile'
            elif expert == 'true':
                status = 'expert-blocked'
            elif g.tag(c) in ('Timeprog03F1ConverterTemplate','TimeprogConverterTemplate'):
                status = 'timetable-format-unverified'
            elif expert != 'false':
                status = 'unknown-expert-level'
            elif g.tag(c) != 'NumericConverter16Template' or g.child(c, 'Type') not in ('US', 'SS', 'SS10'):
                status = 'complex-converter'
            else:
                status = 'candidate-review-required'
            rows.append({
                'templateId': template_id, 'device': dev.get('Name'), 'parameterId': ptid,
                'name': g.child(p, 'Name') if p is not None else '',
                'expertOnly': expert, 'expertFlagSource': expert_source, 'readOnlyCondition': readonly,
                'referenceReadBus': routes.get(template_id,(None,None))[0],
                'referenceWriteBus': routes.get(template_id,(None,None))[1],
                'reviewTopic': COMFORT_REVIEW.get((template_id,ptid)),
                'removeCondition': g.child(p, 'RemoveConditionId') if p is not None else '',
                'inactiveCondition': g.child(p, 'InactiveConditionId') if p is not None else '',
                'clientChooseCondition': g.child(p, 'ClientChooseCondition') if p is not None else '',
                'min': g.child(p, 'MinValueCondition') if p is not None else '',
                'max': g.child(p, 'MaxValueCondition') if p is not None else '',
                'step': g.child(p, 'StepWidth') if p is not None else '',
                'options': g.options(p) if p is not None else {},
                'converter': g.tag(c) if c is not None else '',
                'wireType': g.child(c, 'Type') if c is not None else '',
                'telegram': g.child(c, 'TelegramNr') if c is not None else '',
                'serviceRead': (g.child(c,'ServiceReadNumber') or g.child(c,'ServiceReadNr')) if c is not None else '',
                'timetable': {k: g.child(c, k) for k in ('DayOfWeek','HeatprogNumber','ProgramType','HzkInstance') if g.child(c,k)}
                    if c is not None and g.tag(c) in ('Timeprog03F1ConverterTemplate','TimeprogConverterTemplate') else None,
                'implementedCommand': command, 'status': status
            })
    by_wire = collections.defaultdict(list)
    for row in rows:
        key = telegram_key(row)
        if key is not None:
            by_wire[key].append(row)
    for row in rows:
        if 'parameterId' not in row:
            continue
        peers = by_wire.get(telegram_key(row), [])
        row['potentialWireAliases'] = [
            {'templateId': other['templateId'], 'parameterId':other['parameterId'],
             'name':other['name'], 'status':other['status']}
            for other in peers if other is not row
        ]
        row['unresolvedConditions'] = {
            k: row[k] for k in ('readOnlyCondition','removeCondition','inactiveCondition','clientChooseCondition')
            if row[k].lower() not in ('false','')
        }
        row['newWriteAuthorized'] = False
    return {
        'scope': 'six-reference-device-templates',
        'warning': 'Offline inventory only; no live eligibility or write permission implied. No data sent to ISM7.',
        'counts': dict(collections.Counter(r['status'] for r in rows)),
        'wireAliasGroups': sum(len(v)>1 for v in by_wire.values()),
        'countsByTemplate': {str(t):dict(collections.Counter(r['status'] for r in rows if r['templateId']==t)) for t in TEMPLATES},
        'parameters': rows,
    }

def summary(report):
    lines = ["WOLF write catalog — OFFLINE / NO NEW WRITE PERMISSION"]
    for s, n in sorted(report['counts'].items()):
        lines.append(f"{s:37} {n:5}")
    lines.append(f"Potential wire alias groups: {report['wireAliasGroups']}")
    lines.append("")
    lines.append("Comfort candidates for manual investigation (not enabled):")
    for row in report['parameters']:
        if not row.get('reviewTopic'):
            continue
        lines.append(f"PTID {row['parameterId']} | {row['name']} | {row['status']}")
        lines.append(f"  Reference bus {row['referenceReadBus']} -> {row['referenceWriteBus']}; IN {row['telegram']}; {row['wireType']}; range {row['min']}..{row['max']}; step {row['step']}")
        lines.append(f"  Conditions: {json.dumps(row['unresolvedConditions'], ensure_ascii=False)}; aliases: {len(row['potentialWireAliases'])}")
    return '\n'.join(lines)

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('template_directory',type=pathlib.Path)
    parser.add_argument('--summary',action='store_true',help='show counts and manual comfort shortlist instead of JSON')
    args=parser.parse_args()
    src=args.template_directory
    report = audit(g.lookup(src/'device.xml','DTID'),
                   g.lookup(src/'parameter.xml','PTID'),
                   g.lookup(src/'converter.xml','CTID'), known_profiles())
    print(summary(report) if args.summary else json.dumps(report, ensure_ascii=False, indent=2))
