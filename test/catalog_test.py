import pathlib,sys,importlib.util,xml.etree.ElementTree as ET
root=pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/'tools'))
spec=importlib.util.spec_from_file_location('build_catalog',root/'tools/build-catalog.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
names={270000:('CHA',0x29),220000:('BM-2',0x20),40000:('MM',0x14),190000:('ISM',0x88),340000:('DHK_BM-2',0),360000:('MK_BM-2',0)}
devs={};params={};convs={}
for dtid,(name,wrs) in names.items():
 i=dtid+1
 devs[dtid]=ET.fromstring(f'<DeviceTemplate DTID="{dtid}" Name="{name}"><WRSDeviceIds>{hex(wrs)}</WRSDeviceIds><ParameterReferenceList><ParameterReference PTID="{i}"/></ParameterReferenceList></DeviceTemplate>')
 params[i]=ET.fromstring(f'<NumericParameterDescriptor PTID="{i}"><Name>Temperature</Name><UnitName>degC</UnitName></NumericParameterDescriptor>')
 convs[i]=ET.fromstring(f'<NumericConverter16Template CTID="{i}"><TelegramNr>10179</TelegramNr><Type>SS10</Type></NumericConverter16Template>')
c=m.build(devs,params,convs)
assert len(c['physical'])==3 and len(c['points'])==7
assert c['profile']=='CHA-BM2-MM-tested-v1'
assert {p['id'] for p in c['points']} >= {'CHA_0x8.Temperature','MK_BM-2_0x85.Temperature','raw.BM-2_0x35.Info_10179'}
print('Catalog fixture OK')
