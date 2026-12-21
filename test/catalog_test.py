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

spec=importlib.util.spec_from_file_location('write_audit',root/'tools/audit-write-catalog.py')
wa=importlib.util.module_from_spec(spec);spec.loader.exec_module(wa)
devs={340000:ET.fromstring('<DeviceTemplate DTID="340000" Name="DHK"><ParameterReferenceList><ParameterReference PTID="340016" ExpertOnly="false"/><ParameterReference PTID="340017" ExpertOnly="true"/><ParameterReference PTID="340018" ExpertOnly="false"/><ParameterReference PTID="340019" ExpertOnly="false"/><ParameterReference PTID="340020"/><ParameterReference PTID="340021" ExpertOnly="false"/><ParameterReference PTID="340021" ExpertOnly="true"/></ParameterReferenceList></DeviceTemplate>')}
params={i:ET.fromstring(f'<ListParameterDescriptor PTID="{i}"><Name>test</Name><ReadOnlyConditionId>{"True" if i==340018 else "False"}</ReadOnlyConditionId><KeyValueList>1;1;2;2;3;3</KeyValueList></ListParameterDescriptor>') for i in range(340016,340022)}
convs={i:ET.fromstring(f'<NumericConverter16Template CTID="{i}"><Type>US</Type><TelegramNr>10159</TelegramNr></NumericConverter16Template>') for i in params}
report=wa.audit(devs,params,convs,wa.known_profiles())
rows={r['parameterId']:r for r in report['parameters'] if 'parameterId' in r}
assert rows[340016]['status']=='implemented-profile'
assert rows[340017]['status']=='expert-blocked'
assert rows[340018]['status']=='read-only'
assert rows[340019]['status']=='candidate-review-required'
assert rows[340020]['status']=='expert-blocked'
assert rows[340020]['expertFlagSource']=='default'
assert rows[340020]['expertOnly']=='true'
assert rows[340021]['expertFlagSource']=='mixed'
assert len(rows[340016]['potentialWireAliases'])==5
assert report['wireAliasGroups']==1
assert all(not row['newWriteAuthorized'] for row in rows.values())
assert rows[340021]['status']=='expert-blocked'
assert report['counts']['template-missing']==5
print('Write catalog audit fixture OK')
# Timetable metadata is diagnostic only; no speculative converter or profile.
devs={340000:ET.fromstring('<DeviceTemplate DTID="340000" Name="DHK"><ParameterReferenceList><ParameterReference PTID="320000" ExpertOnly="false"/></ParameterReferenceList></DeviceTemplate>')}
params={320000:ET.fromstring('<OtherParameterDescriptor PTID="320000"><Name>Mo</Name><ReadOnlyConditionId>False</ReadOnlyConditionId></OtherParameterDescriptor>')}
convs={320000:ET.fromstring('<Timeprog03F1ConverterTemplate CTID="320000"><Type>TIMEPROG_03F1</Type><DayOfWeek>1</DayOfWeek><HeatprogNumber>2</HeatprogNumber><ProgramType>0</ProgramType><HzkInstance>0</HzkInstance></Timeprog03F1ConverterTemplate>')}
report=wa.audit(devs,params,convs,wa.known_profiles())
row=next(r for r in report['parameters'] if r.get('parameterId')==320000)
assert row['status']=='timetable-format-unverified'
assert row['timetable']=={'DayOfWeek':'1','HeatprogNumber':'2','ProgramType':'0','HzkInstance':'0'}
assert row['implementedCommand'] is None
print('Timetable audit fixture OK')

# An existing explicit allowlist entry is not silently removed by the corrected expert default.
devs[340000] = ET.fromstring('<DeviceTemplate DTID="340000" Name="DHK"><ParameterReference PTID="340012"/></DeviceTemplate>')
devs[220000] = ET.fromstring('<DeviceTemplate DTID="220000" Name="BM-2"><ParameterReference PTID="220021"/></DeviceTemplate>')
for i in [340012,220021]:
    params[i]=ET.fromstring(f'<NumericParameterDescriptor PTID="{i}"><Name>test</Name><ReadOnlyConditionId>False</ReadOnlyConditionId><RemoveConditionId>C_test</RemoveConditionId></NumericParameterDescriptor>')
    convs[i]=ET.fromstring(f'<NumericConverter16Template CTID="{i}"><Type>SS10</Type><TelegramNr>10107</TelegramNr></NumericConverter16Template>')
report=wa.audit(devs,params,convs,wa.known_profiles())
rows={r['parameterId']:r for r in report['parameters'] if 'parameterId' in r}
assert rows[340012]['status']=='implemented-profile'
assert rows[340012]['expertOnly']=='true'
assert rows[220021]['status']=='expert-blocked'
assert rows[220021]['reviewTopic']
assert rows[220021]['unresolvedConditions']=={'removeCondition':'C_test'}
assert rows[220021]['potentialWireAliases'][0]['parameterId']==340012
assert report['wireAliasGroups']==1
assert 'NO NEW WRITE PERMISSION' in wa.summary(report)
print('Expert default and cross-template alias fixture OK')
