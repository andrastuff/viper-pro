import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { SkillEngine, SkillLoader, parseSkillMarkdown } from '../src/skills/index.ts';

test('common YAML folded descriptions and nested JSON schemas parse; unsafe skill names are rejected',async()=>{
  const parsed=parseSkillMarkdown('---\nname: example\ndescription: >\n  First line\n  next line\nparameters:\n  type: object\n  properties:\n    value:\n      type: number\n---\n# SOP','fallback');
  assert.match(parsed.metadata.description,/First line next line/); assert.equal(parsed.metadata.parameters.properties.value.type,'number');
  const loader=new SkillLoader('skills'); await loader.loadAll(); await assert.rejects(loader.get('../outside'));
  const plotter=await loader.get('python-data-plotter'); assert.equal(plotter.entryScript.name,'plot.py'); assert.equal(plotter.revision.length,64);
});

test('real Python skill computes statistics, all chart types, regression and safe workspace PNGs',async()=>{
  const workspace=await fs.mkdtemp(path.resolve('artifacts/python-tests-'));
  const skills=new SkillEngine('skills',{workspaceRoot:workspace}); await skills.init();
  const skill=await skills.getSkill('python-data-plotter'); assert.ok(skill);
  const execute=params=>skills.execute({skill:skill.metadata.name,revision:skill.revision,params,timeoutMs:30000});
  const data=Array.from({length:12},(_,i)=>({month:String(i+1),x:i+1,y:2*(i+1)+3,other:30-i}));
  try{
    await assert.rejects(skills.execute({skill:skill.metadata.name,revision:'0'.repeat(64),params:{data}}),/changed/);
    const summary=await execute({data,operation:'summary'}); assert.equal(summary.exitCode,0,summary.stderr);
    assert.equal(summary.parsedOutput.summary.y.mean,16); assert.equal(summary.parsedOutput.rowCount,12);
    for(const chartType of ['bar','line','area','pie','scatter','histogram']){
      const result=await execute({data,x:'x',y:'y',chartType,title:'Laporan Ω — '+chartType});
      assert.equal(result.exitCode,0,JSON.stringify(result.parsedOutput)); const output=result.parsedOutput;
      assert.equal(output.charts[0].kind,'viper_chart_v1'); assert.equal(output.charts[0].chartType,chartType);
      assert.equal(output.charts[0].title,'Laporan Ω — '+chartType);
      assert.ok((await fs.stat(path.join(workspace,output.artifact.path))).size>1000);
      assert.equal(JSON.stringify(output).includes('localhost'),false);
    }
    const correlation=await execute({data,operation:'correlation'}); assert.equal(correlation.parsedOutput.charts[0].chartType,'heatmap');
    const regression=await execute({data,operation:'regression',x:'x',y:'y'});
    assert.equal(regression.exitCode,0,JSON.stringify(regression.parsedOutput)); assert.equal(regression.parsedOutput.regression.slope,2);
    const invalid=await execute({dataFile:'../private.csv'}); assert.notEqual(invalid.exitCode,0);
    const noData=await skills.execute({skill:skill.metadata.name,params:{}}).catch(error=>error); assert.ok(noData instanceof Error);
  }finally{ await fs.rm(workspace,{recursive:true,force:true}); }
});

test('searchSkills uses Hybrid BM25 + bilingual semantic matching for skill_list', async () => {
  const { searchSkills } = await import('../src/skills/search.ts');
  const catalog = [
    { name: 'python-data-plotter', description: 'Generate chart and regression plot from CSV data', parameters: {}, revision: 'a'.repeat(64), scriptCount: 1, runtimes: ['python'], tags: ['analytics'] },
    { name: 'docker-audit', description: 'Inspect running containers and memory usage', parameters: {}, revision: 'b'.repeat(64), scriptCount: 1, runtimes: ['bash'], tags: ['ops'] },
  ];
  const empty = searchSkills(catalog, '', 10);
  assert.equal(empty.total, 2);

  const byIndo = searchSkills(catalog, 'grafik penjualan', 5);
  assert.equal(byIndo.items[0].name, 'python-data-plotter', 'grafik matches chart/plot via bilingual semantic + BM25');

  const byRuntime = searchSkills(catalog, 'container', 5);
  assert.equal(byRuntime.items[0].name, 'docker-audit');
});
