import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {execFileSync} from 'node:child_process';
import {GitWorktrees} from '../src/worktrees/manager.ts';
import {dispatchOsTool} from '../src/tools/os/registry/index.ts';
const git=(cwd,...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@localhost',...args],{cwd,encoding:'utf8',windowsHide:true});

test('managed worktrees snapshot dirty work, survive restart and roll back only their own files byte-for-byte',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'viper-worktrees-'));
 try{
  git(root,'init','--quiet');git(root,'config','core.autocrlf','true');
  await fs.writeFile(path.join(root,'.gitignore'),'.env\n');await fs.writeFile(path.join(root,'source.txt'),'committed\n');
  git(root,'add','.');git(root,'commit','--quiet','-m','initial');
  const mainHead=git(root,'rev-parse','HEAD'),mainIndex=await fs.readFile(path.join(root,'.git/index'));
  await fs.writeFile(path.join(root,'source.txt'),'dirty\n');await fs.writeFile(path.join(root,'new.txt'),'untracked\r\n');await fs.writeFile(path.join(root,'.env'),'secret-fixture');
  await fs.appendFile(path.join(root,'.gitignore'),'node_modules/\n');git(root,'add','.gitignore');git(root,'commit','--quiet','-m','ignore deps');
  await fs.mkdir(path.join(root,'node_modules','dep'),{recursive:true});await fs.writeFile(path.join(root,'node_modules','dep','index.js'),'x');
  await fs.writeFile(path.join(root,'package.json'),'{}');git(root,'add','package.json');git(root,'commit','--quiet','-m','pkg');
  const pkgHead=git(root,'rev-parse','HEAD'),pkgIndex=await fs.readFile(path.join(root,'.git/index'));
  const manager=await GitWorktrees.at(root),created=await manager.create({label:'feature experiment'});
  assert.match(created.id,/^[a-f0-9]{12}$/,'short id keeps paths under the Windows limit');
  assert.deepEqual(created.dependencies,['.'],'node_modules linked into the worktree');
  assert.equal(await fs.readFile(path.join(created.path,'node_modules','dep','index.js'),'utf8'),'x');
  assert.equal((await manager.create({label:'bare',linkDependencies:false})).dependencies.length,0);
  assert.equal(await fs.readFile(path.join(created.path,'source.txt'),'utf8'),'dirty\n');
  assert.equal(await fs.readFile(path.join(created.path,'new.txt'),'utf8'),'untracked\r\n');
  await assert.rejects(fs.access(path.join(created.path,'.env')));
  assert.equal(git(root,'rev-parse','HEAD'),pkgHead);assert.deepEqual(await fs.readFile(path.join(root,'.git/index')),pkgIndex);
  assert.equal((await manager.diff(created.id)).fileCount,0,'the dependency link is ignored, not a change');
  await fs.writeFile(path.join(created.path,'source.txt'),'experiment\n');await fs.writeFile(path.join(created.path,'added.txt'),'new experiment');
  const restarted=await GitWorktrees.at(root);assert.equal((await restarted.list()).items.length,2);
  assert.equal((await restarted.diff(created.id,false)).fileCount,2);
  const preview=await restarted.rollback(created.id);assert.equal(preview.dryRun,true);assert.ok(preview.wouldRestore.includes('source.txt'));
  assert.equal(await fs.readFile(path.join(created.path,'source.txt'),'utf8'),'experiment\n');
  const restored=await restarted.rollback(created.id,false,true);assert.ok(restored.safetyCheckpoint);
  assert.equal(await fs.readFile(path.join(created.path,'source.txt'),'utf8'),'dirty\n');await assert.rejects(fs.access(path.join(created.path,'added.txt')));
  assert.equal(await fs.readFile(path.join(root,'source.txt'),'utf8'),'dirty\n');assert.equal(git(root,'rev-parse','HEAD'),pkgHead);
  assert.equal(await fs.readFile(path.join(root,'node_modules','dep','index.js'),'utf8'),'x','rollback never touches linked dependencies');
  assert.deepEqual(await fs.readFile(path.join(root,'.git/index')),pkgIndex);void mainHead;void mainIndex;
  git(created.path,'switch','--detach');await assert.rejects(restarted.rollback(created.id,false,true));
  await assert.rejects(restarted.diff('../../outside'));
  assert.equal(git(root,'status','--porcelain').includes('.viper'),false,'managed storage never leaks into main status');
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('worktree tool dispatch denies an enclosing repository outside the configured workspace',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'viper-worktree-boundary-'));
 try{git(root,'init','--quiet');await fs.mkdir(path.join(root,'child'));
  await assert.rejects(dispatchOsTool('os_git_worktree_create',{}, {workspaceRoot:path.join(root,'child')}),/outside/);
   await assert.rejects(dispatchOsTool('os_git_worktree_create',{}, {workspaceRoot:root,requireDocker:true}),/native execution disabled/);
   await assert.rejects(dispatchOsTool('os_git_worktree_remove',{worktreeId:'abcdef123456'}, {workspaceRoot:root,requireDocker:true}),/native execution disabled/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('os_git_worktree_remove unlinks node_modules junctions first without touching source node_modules',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'viper-worktree-remove-'));
 try{
  git(root,'init','--quiet');
  await fs.writeFile(path.join(root,'.gitignore'),'node_modules/\n');
  await fs.writeFile(path.join(root,'package.json'),'{}');
  git(root,'add','.');git(root,'commit','--quiet','-m','init');
  await fs.mkdir(path.join(root,'node_modules','dep'),{recursive:true});
  await fs.writeFile(path.join(root,'node_modules','dep','index.js'),'keep-me');
  const manager=await GitWorktrees.at(root),created=await manager.create({label:'cleanup test'});
  assert.deepEqual(created.dependencies,['.']);
  const preview=await dispatchOsTool('os_git_worktree_remove',{cwd:root,worktreeId:created.id},{workspaceRoot:root});
  assert.equal(preview.dryRun,true);assert.deepEqual(preview.unlinkedDependencies,['.']);
  assert.equal((await manager.list()).items.length,1);
  const removed=await dispatchOsTool('os_git_worktree_remove',{cwd:root,worktreeId:created.id,dryRun:false,force:true},{workspaceRoot:root});
  assert.equal(removed.dryRun,false);assert.equal(removed.removed,true);assert.deepEqual(removed.unlinkedDependencies,['.']);
  assert.equal((await manager.list()).items.length,0);
  await assert.rejects(fs.access(created.path));
  assert.equal(await fs.readFile(path.join(root,'node_modules','dep','index.js'),'utf8'),'keep-me');
  assert.equal(git(root,'branch','--list',created.branch).trim(),'');
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
