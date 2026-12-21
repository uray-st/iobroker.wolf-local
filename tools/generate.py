#!/usr/bin/env python3
"""Build a read-only mapping from a local ISM7 configuration and upstream XML templates.
Derived from documented ISM7 telegram definitions and converter semantics in zivillian/ism7mqtt (GPL-3.0).
"""
import collections, json, pathlib, re, sys, xml.etree.ElementTree as ET

SCALES={'US':(False,1),'SS':(True,1),'SS10':(True,0.1),'US10':(False,0.1),'SS100':(True,0.01),'SSPR':(True,1/255),'US4':(False,0.25),'IntDiv60':(False,1/60)}
def tag(x): return x.tag.split('}')[-1]
def child(x,name,default=''):
    return next(((y.text or '').strip() for y in x if tag(y)==name),default)
def lookup(path,attr): return {int(e.attrib[attr]):e for e in ET.parse(path).iter() if attr in e.attrib and (tag(e).endswith('Template') or tag(e).endswith('Descriptor'))}
def clean(n):
    n=n.translate(str.maketrans({'ä':'ae','ö':'oe','ü':'ue','Ä':'Ae','Ö':'Oe','Ü':'Ue','ß':'ss'}))
    # Match the existing MQTT adapter's names for the common cases, strip trailing punctuation.
    return re.sub(r'[.\[\]*,;\'"`<>\\?/:+#\s]', '_',n.rstrip('.')).strip('_') or 'Parameter'
def options(p):
    fields=child(p,'KeyValueList').split(';'); result={}
    for i in range(0,len(fields)-1,2):
        if re.fullmatch(r'-?\d+(?:\.\d+)?',fields[i]) and fields[i+1]: result[fields[i]]=fields[i+1]
    return result

def make(config,devs,params,convs):
    output=[]; skip=collections.Counter(); used=set(); devices=[]
    for d in config['Devices']:
        did=int(d['DeviceTemplateId']); bus=d['ReadBusAddress']
        if not re.fullmatch(r'0x[0-9a-fA-F]{1,2}',bus): raise ValueError(f'Invalid bus {bus}')
        group=clean(devs[did].attrib['Name'])+'_'+bus
        ids=[int(x) for x in d['Parameter']]; duplicates=collections.Counter(clean(child(params[i],'Name')) for i in ids if i in params and i in convs)
        n=0
        for i in dict.fromkeys(ids):
            p=params.get(i);c=convs.get(i)
            if p is None or c is None:skip['missing template']+=1;continue
            name=child(p,'Name'); kind=tag(c); typ=child(c,'Type'); unit=child(p,'UnitName')
            base=group+'.'+clean(name); pid=base+(f'.{i}' if duplicates[clean(name)]>1 else '')
            if pid in used:pid=base+f'.{i}'
            if pid in used:raise ValueError(f'Duplicate state {pid}')
            item={'id':pid,'name':name,'parameterId':i,'bus':bus,'unit':unit,'kind':'number','telegrams':[]}
            # Preserve explicit write address information when the imported
            # configuration has it. Do not invent a write address for other devices.
            write_bus = d.get('WriteBusAddress')
            if isinstance(write_bus, str) and re.fullmatch(r'0x[0-9a-fA-F]{1,2}',write_bus):
                item['writeBusAddress'] = '0x'+format(int(write_bus,16),'X')

            try:
                service=child(c,'ServiceReadNumber') or child(c,'ServiceReadNr')
                if service:item['service']=int(service)
                if kind=='NumericConverter16Template' and typ in SCALES:
                    item['telegrams']=[int(child(c,'TelegramNr'))];item['signed'],item['scale']=SCALES[typ]
                elif kind=='NumericConverter32Template' and typ=='UINT32':
                    item['kind']='uint32';item['telegrams']=[int(child(c,'TelegramNrLow')),int(child(c,'TelegramNrHigh'))]
                elif kind=='BinaryReadOnlyConverterTemplate':
                    item['kind']='bit';item['telegrams']=[int(child(c,'TelegramNr'))];item['bit']=int(child(c,'Bitnumber'));item['on']=int(child(c,'OnValue'))
                elif kind in ('BM2TimeConverterTemplate','BM2DateConverterTemplate'):
                    item['kind']='time' if kind=='BM2TimeConverterTemplate' else 'date';item['telegrams']=[int(child(c,'TelegramNr'))]
                elif kind=='MixerStateConverterTemplate':
                    item['kind']='mixer';item['telegrams']=[int(child(c,'TelegramNrOpen')),int(child(c,'TelegramNrClose'))]
                else:skip[kind+' '+typ]+=1;continue
                if any(not 0<=t<=65535 for t in item['telegrams']):raise ValueError('telegram range')
            except (ValueError,TypeError):skip['invalid template']+=1;continue
            if tag(p)=='ListParameterDescriptor' and item['kind'] not in ('time','date'):
                opt=options(p)
                if opt:item['options']=opt
            used.add(pid);output.append(item);n+=1
        devices.append({'name':group,'configured':len(ids),'mapped':n})
    # Preserve the initial diagnostic state alongside the real, named point.
    if any(p['bus'].lower()=='0x35' and p['parameterId']==340001 for p in output):
        output.append({'id':'raw.BM-2_0x35.Info_10179','name':'Info 10179 (raw)','bus':'0x35','kind':'number','telegrams':[10179],'signed':False,'scale':1,'unit':''})
    return {'version':1,'devices':devices,'skipped':dict(skip),'points':output}

def main():
    if len(sys.argv)!=4:raise SystemExit('usage: generate.py parameter.json template-directory output.json')
    cfg=json.loads(pathlib.Path(sys.argv[1]).read_text(encoding='utf-8-sig'));source=pathlib.Path(sys.argv[2]);dest=pathlib.Path(sys.argv[3]);m=make(cfg,lookup(source/'device.xml','DTID'),lookup(source/'parameter.xml','PTID'),lookup(source/'converter.xml','CTID'))
    if not m['points']:raise ValueError('Keine unterstützten Lesepunkte gefunden')
    dest.write_text(json.dumps(m,ensure_ascii=False,indent=2)+'\n',encoding='utf-8');print(json.dumps({k:v for k,v in m.items() if k!='points'},ensure_ascii=False,indent=2));print(f"{len(m['points'])} Lesepunkte erzeugt (inkl. Diagnosepunkt, falls vorhanden)")
if __name__=='__main__':main()
