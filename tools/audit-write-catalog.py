#!/usr/bin/env python3
"""Read-only inventory of write candidates from local vendor XML, not an enable list."""
import collections
import json
import pathlib
import subprocess
import sys
import generate as g

ROOT = pathlib.Path(__file__).resolve().parents[1]
TEMPLATES = (190000, 220000, 270000, 40000, 340000, 360000)

def known_profiles():
    code = "JSON.stringify(require('./lib/write-control').CATALOG.map(d=>({templateId:d.c.base,parameterId:d.parameterId,command:d.command})))"
    profiles = json.loads(subprocess.check_output(
        ['node', '-p', code], cwd=ROOT, text=True, timeout=30
    ))
    return {(p['templateId'], p['parameterId']): p['command'] for p in profiles}

def audit(devs, params, convs, known):
    rows = []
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
            expert_flags = {r.get('ExpertOnly', '').lower() for r in refs}
            expert = 'true' if 'true' in expert_flags else 'false' if expert_flags == {'false'} else 'unknown'
            seen.add(ptid)
            p, c = params.get(ptid), convs.get(ptid)
            command = known.get((template_id, ptid))
            readonly = g.child(p, 'ReadOnlyConditionId') if p is not None else ''
            if readonly.lower() == 'true':
                status = 'read-only'
            elif expert == 'true':
                status = 'expert-blocked'
            elif p is None or c is None:
                status = 'missing-definition'
            elif readonly.lower() != 'false':
                status = 'conditional-or-unknown-readonly'
            elif command:
                status = 'implemented-profile'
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
                'expertOnly': expert, 'readOnlyCondition': readonly,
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
                'timetable': {k: g.child(c, k) for k in ('DayOfWeek','HeatprogNumber','ProgramType','HzkInstance') if g.child(c,k)}
                    if c is not None and g.tag(c) in ('Timeprog03F1ConverterTemplate','TimeprogConverterTemplate') else None,
                'implementedCommand': command, 'status': status
            })
    return {
        'scope': 'six-reference-device-templates',
        'warning': 'Offline inventory only; no live eligibility or write permission implied. No data sent to ISM7.',
        'counts': dict(collections.Counter(r['status'] for r in rows)),
        'parameters': rows,
    }

if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('usage: audit-write-catalog.py template-directory')
    src = pathlib.Path(sys.argv[1])
    report = audit(g.lookup(src/'device.xml','DTID'),
                   g.lookup(src/'parameter.xml','PTID'),
                   g.lookup(src/'converter.xml','CTID'), known_profiles())
    print(json.dumps(report, ensure_ascii=False, indent=2))
