import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {mkdtemp,writeFile,symlink,rm,mkdir} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {registerHooks} from 'node:module'
import {parseDisruptionReport,disruptionPanels,MAX_DISRUPTION_REPORT_BYTES,validDisruptionReportId} from '../lib/disruption-reports.ts'
registerHooks({resolve(specifier,context,next){
 if(specifier==='./disruption-reports'&&context.parentURL?.endsWith('/disruption-reports-server.ts'))return {url:new URL('../lib/disruption-reports.ts',import.meta.url).href,shortCircuit:true}
 return next(specifier,context)
}})
const {readDisruptionReport,listDisruptionReports}=await import('../lib/disruption-reports-server.ts')
const fixture=()=>JSON.parse(readFileSync(new URL('./fixtures/disruption-comparison.json',import.meta.url),'utf8'))
const parse=value=>parseDisruptionReport(value,'pilot')
test('real completed pilot retains audited effects, incomplete trips and exclusions; parsing is idempotent',()=>{
 const report=parse(fixture())
 assert.equal(report.comparison.affectedPersonCount,141);assert.equal(report.comparison.matchedCarTrips,42392)
 assert.equal(report.comparison.excludedScheduleMismatchPersonIds.length,67);assert.equal(report.incident.summary.uncompletedStartedTripCount,178)
 assert.deepEqual(report.incident.summary.personDecisionCounts,{Reroute:66,Wait:1})
 assert.ok(Math.abs(report.comparison.observedTripDistanceDeltaMeters.mean-451.58650515933306)<1e-10)
 assert.deepEqual(parse(report),report)
})
test('incomplete or mismatched executions and controls cannot masquerade as audited comparisons',()=>{
 for(const change of [r=>r.status='running',r=>r.incident.execution.outcome='stopped',r=>r.reference.execution.finalStatus.currentTick=1,r=>r.controls.sameRuntimeSettings=false,r=>r.incident.execution.imageTag='other',r=>r.incident.execution.simulationId=r.reference.execution.simulationId]){const r=fixture();change(r);assert.throws(()=>parse(r))}
})
test('invalid numbers, doubled mirror decisions and inconsistent effect populations are rejected',()=>{
 for(const change of [r=>r.comparison.observedTripElapsedDeltaTicks.mean=NaN,r=>r.cohort.secondsPerTick=0,r=>r.incident.summary.personDecisionCounts.Reroute=132,r=>r.comparison.observedTripElapsedDeltaTicks.count=140,r=>r.comparison.affectedPersonCount=100,r=>r.incidents[0].event.beginTick=1]){const r=fixture();change(r);assert.throws(()=>parse(r))}
})
test('no observed outcomes remain unavailable rather than becoming measured zeros',()=>{
 const r=fixture();r.comparison.matchedCarTripsWithObservedIncidents=0
 for(const name of ['observedTripElapsedDeltaTicks','observedTripDistanceDeltaMeters'])r.comparison[name]={count:0,mean:null,median:null,p95:null}
 const report=parse(r),panel=disruptionPanels(report).find(p=>p.title==='Matched trip effects')
 assert.deepEqual(panel.data.rows[1].slice(1),[0,null,null,null,null]);r.comparison.observedTripElapsedDeltaTicks.mean=1;assert.throws(()=>parse(r))
})
test('all export panels retain source identities, exclusion counts, unsupported measures and physical units',()=>{
 const r=fixture();r.cohort.secondsPerTick=2
 const report=parse(r),panels=disruptionPanels(report),effects=panels.find(p=>p.title==='Matched trip effects').data
 assert.equal(effects.rows[1][2],report.comparison.observedTripElapsedDeltaTicks.mean*2);assert.equal(effects.rows[1][5],report.comparison.observedTripDistanceDeltaMeters.mean)
 const quality=panels.find(p=>p.title==='Incident scope and quality').data.rows
 assert.ok(quality.some(r=>r[0]==='Excluded persons with inconsistent totals'&&r[1]===67))
 assert.ok(quality.some(r=>r[0]==='Exact waiting duration'&&r[1]==='Not instrumented'))
 assert.ok(quality.some(r=>r[0]==='Reference execution'&&r[1]===report.reference.execution.simulationId))
 assert.ok(quality.some(r=>r[0]==='Incident execution'&&r[1]===report.incident.execution.simulationId))
 assert.equal(panels.find(p=>p.title==='Before-entry decisions').data.items.reduce((n,a)=>n+a.value,0),67)
})
test('catalogue ignores malformed reports, enforces size bounds and cannot read outside its configured directory',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'htc-disruptions-'))
 try{
  const directory=path.join(root,'reports');await mkdir(directory)
  assert.deepEqual(await listDisruptionReports(path.join(root,'absent')),{enabled:false,reports:[],invalidReports:0})
  await writeFile(path.join(directory,'pilot.json'),JSON.stringify(fixture()));await writeFile(path.join(directory,'broken.json'),'{}')
  await writeFile(path.join(root,'outside.json'),JSON.stringify(fixture()));await symlink(path.join(root,'outside.json'),path.join(directory,'escape.json'))
  const list=await listDisruptionReports(directory);assert.equal(list.reports.length,1);assert.equal(list.reports[0].id,'pilot');assert.equal(list.invalidReports,2)
  assert.equal((await readDisruptionReport(directory,'pilot')).comparison.affectedPersonCount,141)
  await assert.rejects(readDisruptionReport(directory,'../outside'));await assert.rejects(readDisruptionReport(directory,'escape'))
  await writeFile(path.join(directory,'large.json'),' '.repeat(MAX_DISRUPTION_REPORT_BYTES+1));await assert.rejects(readDisruptionReport(directory,'large'),/2 MiB/)
  assert.equal(validDisruptionReportId('a/b'),false);assert.equal(validDisruptionReportId('x'.repeat(97)),false)
 }finally{await rm(root,{recursive:true,force:true})}
})

test('measured wait and removal outcomes preserve zero, censoring and unavailable legacy values',()=>{
 const raw=fixture()
 assert.equal(parse(raw).incident.summary.disruptionOutcomes,null)
 const values={instrumentationVersion:1,completedWaitIntervals:2,completedWaitSeconds:15.5,truncatedWaitIntervals:1,truncatedWaitSeconds:8,canceledActivities:3,skippedActivities:1}
 raw.incident.summary.disruptionOutcomes=values
 const report=parse(raw)
 assert.deepEqual(report.incident.summary.disruptionOutcomes,values)
 const panel=disruptionPanels(report).find(p=>p.title==='Measured waiting and activity changes')
 assert.deepEqual(panel.data.rows[1],["Measured completed waiting (s)",null,15.5])
 assert.deepEqual(panel.data.rows[3],["Observed waiting before horizon (s)",null,8])
 assert.deepEqual(parse(report),report)
 for(const field of ['completedWaitSeconds','truncatedWaitSeconds','canceledActivities']){const r=structuredClone(raw);r.incident.summary.disruptionOutcomes[field]=-1;assert.throws(()=>parse(r))}
 raw.incident.summary.disruptionOutcomes.completedWaitIntervals=0
 assert.throws(()=>parse(raw))
 raw.incident.summary.disruptionOutcomes.completedWaitSeconds=0
 assert.equal(parse(raw).incident.summary.disruptionOutcomes.completedWaitSeconds,0)
})
