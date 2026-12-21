#!/usr/bin/env python3
"""Build a local read-only candidate catalog; no vendor tables bundled."""
import json,sys,pathlib
import generate as g
# Exact tested physical topology. Virtual addresses are not inferred for other installations.
PROFILE=[(270000,'0x8'),(220000,'0x35'),(40000,'0x51'),(190000,'0x00'),(340000,'0x35'),(360000,'0x85')]
PHYSICAL=[('0x8','0x29'),('0x35','0x20'),('0x51','0x14')]
def build(devs,params,convs):
    config={'Devices':[]}
    for dtid,bus in PROFILE:
        template=devs[dtid]
        expected={270000:0x29,220000:0x20,40000:0x14,190000:0x88,340000:0,360000:0}[dtid]
        if int(g.child(template,'WRSDeviceIds'),16)!=expected:
            raise ValueError(f'Unexpected WRS identifier for {dtid}')
        ids=sorted({int(x.get('PTID')) for x in template.iter() if g.tag(x)=='ParameterReference' and x.get('PTID') is not None})
        if not ids:raise ValueError(f'No references for {dtid}')
        config['Devices'].append({'DeviceTemplateId':dtid,'ReadBusAddress':bus,'Parameter':ids})
    catalog=g.make(config,devs,params,convs)
    catalog['profile']='CHA-BM2-MM-tested-v1';catalog['physical']=[{'bus':b,'deviceId':d} for b,d in PHYSICAL]
    return catalog
if __name__=='__main__':
    if len(sys.argv)!=3:raise SystemExit('usage: build-catalog.py template-directory output.json')
    src=pathlib.Path(sys.argv[1]);out=pathlib.Path(sys.argv[2])
    c=build(g.lookup(src/'device.xml','DTID'),g.lookup(src/'parameter.xml','PTID'),g.lookup(src/'converter.xml','CTID'))
    if not c['points']:raise ValueError('Empty catalog')
    out.write_text(json.dumps(c,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(f"{c['profile']}: {len(c['points'])} Kandidaten")
