"use strict";
const path=require('node:path');
const fs=require('node:fs');
let playwright;
try { playwright=require('playwright'); }
catch {
 const candidates=[process.env.PLAYWRIGHT_MODULE_PATH,
   path.resolve(path.dirname(process.execPath),'..','node_modules','playwright'),
   path.join(require('node:os').homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','node_modules','playwright')].filter(Boolean);
 const modulePath=candidates.find(candidate=>fs.existsSync(candidate));
 if(!modulePath)throw new Error('浏览器测试需要 Playwright；可通过 PLAYWRIGHT_MODULE_PATH 指定安装位置。');
 playwright=require(modulePath);
}
const {createServer}=require('../server.js');
const name=require('../package.json').name.includes('blockly')?'Blockly':'Python';
const browserPaths=[process.env.CHENLONG_BROWSER_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean);
(async()=>{
 const server=createServer();
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const port=server.address().port;
 let browser;
 try {
  browser=await playwright.chromium.launch({executablePath:browserPaths.find(p=>fs.existsSync(p)),headless:true,args:['--enable-webgl','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+port+'/',{waitUntil:'load'});if(name==='Python')await page.waitForFunction(()=>pythonReady,{timeout:60000});
  const keys=await page.locator('#sceneSelect option').evaluateAll(nodes=>nodes.map(n=>n.value));const checks=[];
  async function load(key){await page.evaluate(async key=>{document.querySelector('#sceneSelect').value=key;await loadMission(key);},key);}
  for(const key of keys){
   await load(key);
   const state=await page.evaluate(()=>({snapshot:missionProgressSnapshot(),spec:missionAttempt.spec.type,done:missionAttempt.completed,packageCount:missionAttempt.requiredPackageIds.size,points:missionAttempt.checkpointPoints.length}));
   checks.push({test:'initial',key,pass:state.snapshot.completed===0&&!state.done,state});
   if (name === 'Blockly') {
    const scorePanels = await page.locator('#primaryScoreHud').count();
    checks.push({test:'no-scoring-panel',key,pass:scorePanels===0,state:scorePanels});
   }
   if(state.spec==='delivery'){
    const delivery=await page.evaluate(()=>{
     const packages=ensureMissionPackages();const required=packages.filter(p=>missionAttempt.requiredPackageIds.has(p.id));
     for(const p of required){p.x=activeMission.goal[0];p.z=activeMission.goal[1];}
     heldPackageId=required.at(-1)?.id||null;evaluateMissionProgress({allowComplete:false,announce:false});const holding=missionProgressSnapshot();
     heldPackageId=null;evaluateMissionProgress({allowComplete:true,announce:false});const delivered=missionProgressSnapshot();return{holding,delivered,done:missionAttempt.completed,bar:document.querySelector('#missionProgressBar').style.width};
    });
    checks.push({test:'delivery-completion',key,pass:delivery.holding.completed===state.packageCount-1&&delivery.delivered.completed===state.packageCount&&delivery.done&&delivery.bar==='100%',state:delivery});
    await page.click('#resetButton');const reset=await page.evaluate(()=>({snapshot:missionProgressSnapshot(),done:missionAttempt.completed,packages:ensureMissionPackages(),baseline:missionBaseline.packages}));checks.push({test:'reset-delivery',key,pass:reset.snapshot.completed===0&&!reset.done});
   }
   if(state.spec==='checkpoints'){
    const seq=await page.evaluate(()=>{
     function at(point){robotPose.x=point[0];robotPose.z=point[1];if(missionAttempt.taskEngine)missionAttempt.taskEngine.previous=null;evaluateMissionProgress({allowComplete:true,announce:false});}
     at(activeMission.goal);const early=missionAttempt.completed;
     at(missionAttempt.checkpointPoints.at(-1));const unordered=missionAttempt.nextCheckpointIndex;
     for(const point of missionAttempt.checkpointPoints)at(point);
     const beforeGoal=missionAttempt.completed;at(activeMission.goal);return{early,unordered,beforeGoal,done:missionAttempt.completed,snapshot:missionProgressSnapshot()};
    });checks.push({test:'checkpoint-order-completion',key,pass:!seq.early&&seq.unordered===0&&!seq.beforeGoal&&seq.done,state:seq});
   }
   await load(key);
   const saved=await page.evaluate(async()=>{
    const before=missionProgressSnapshot(),env=activeMission.environment,taskId=activeMission.taskId||activeMission.competition?.config?.taskId||null;const payload=createMapPayload('qa');
    try{await loadMission('patrol');await applyMapPayload(payload);return{before,after:missionProgressSnapshot(),env,afterEnv:activeMission.environment,taskId,afterTaskId:activeMission.taskId||activeMission.competition?.config?.taskId||null};}catch(e){return{error:e.message,before,env,taskId};}
   });checks.push({test:'saved-map-roundtrip',key,pass:!saved.error&&saved.before.total===saved.after.total&&saved.taskId===saved.afterTaskId,state:saved});
  }
  await load('patrol');const beforeErrors=errors.length;await page.evaluate(()=>document.querySelector('#clearSceneButton').click());await page.waitForTimeout(80);const cleared=await page.evaluate(()=>({snapshot:missionProgressSnapshot(),goal:activeMission.goal,count:ensureMissionPackages().length,done:missionAttempt?.completed}));checks.push({test:'clear-scene',pass:errors.length===beforeErrors&&cleared.count===0&&cleared.goal===null,state:cleared,errors:errors.slice(beforeErrors)});
  await load(name==='Python'?'guangyang':'guangyangFinal1');await load('patrol');const collapsed=await page.locator('#missionCard').evaluate(n=>n.classList.contains('is-collapsed'));checks.push({test:'task-card-restores-preference',pass:!collapsed,collapsed});
  await load('patrol');
  await page.evaluate(() => document.querySelector('#clearSceneButton').click());
  const repair = await page.evaluate(() => {
    activeMission.goal = [2,0];
    activeMission.packages = [{id:'repair-package',x:-2,z:0}];
    commitMissionEdit();
    return {snapshot:missionProgressSnapshot(),done:missionAttempt.completed};
  });
  checks.push({test:'rebuild-cleared-map',pass:repair.snapshot.total===1&&repair.snapshot.completed===0&&!repair.done,state:repair});
  const fixture={id:'qa-runtime-map',name:'qa',title:'任务：测试配送',text:'本地接口回归',environment:'sandbox',obstacles:[],walls:[],packages:[{id:'qa-package',x:0,z:-0.8}],goal:[0,-2.75],start:[0,0,0],completion:{type:'delivery',deliveryRadius:0.8,goalRadius:0.5},mapSize:12,mapStyle:'basic'};
  await page.evaluate(async payload => { await applyMapPayload(payload); },fixture);
  const mapIdentity = await page.evaluate(() => typeof activePythonWorkspaceTaskId==='function' ? activePythonWorkspaceTaskId() : activeBlocklyWorkspaceTaskId());
  checks.push({test:'saved-map-draft-identity',pass:mapIdentity==='map:qa-runtime-map',state:mapIdentity});
  if(name==='Python')await page.locator('#pythonEditor').fill('robot.grab()\nrobot.forward(25)\nrobot.release()\nprint("must-not-run-after-completion")');
  else await page.evaluate(()=>{Blockly.Events.disable();try{workspace.clear();Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom('<xml><block type="robot_start"><statement name="DO"><block type="robot_gripper"><field name="ACTION">grab</field><next><block type="robot_move_cm"><field name="DIR">forward</field><value name="DISTANCE_CM"><shadow type="math_number"><field name="NUM">25</field></shadow></value><next><block type="robot_gripper"><field name="ACTION">release</field><next><block type="text_print"><value name="TEXT"><shadow type="text"><field name="TEXT">must-not-run-after-completion</field></shadow></value></block></next></block></next></block></next></block></next></block></statement></block></xml>'),workspace);}finally{Blockly.Events.enable();}updateCode();});
  await page.evaluate(()=>runProgram({runMode:'debug',playbackRate:8}));
  const completed = await page.evaluate(()=>({done:missionAttempt.completed,output:document.querySelector('#pythonOutputContent')?.textContent||'',log:document.querySelector('#actionLog').textContent,bar:document.querySelector('#missionProgressBar').style.width}));
  checks.push({test:'real-delivery-and-stop-on-completion',pass:completed.done&&completed.bar==='100%'&&!completed.output.includes('must-not-run-after-completion')&&!completed.log.includes('must-not-run-after-completion'),state:completed});
  if(name==='Python')await page.waitForFunction(()=>pythonReady,{timeout:60000});
  await page.click('#resetButton');
  const reset = await page.evaluate(()=>({progress:missionProgressSnapshot().completed,done:missionAttempt.completed}));
  checks.push({test:'reset-after-real-completion',pass:reset.progress===0&&!reset.done,state:reset});
  if(name==='Blockly') {
   const legacySeconds = await page.evaluate(async()=>{
    Blockly.Events.disable();
    try{workspace.clear();Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom('<xml><block type="robot_start"><statement name="DO"><block type="robot_move"><field name="DIR">forward</field><value name="SECONDS"><shadow type="math_number"><field name="NUM">0.2</field></shadow></value><next><block type="robot_turn_left"><value name="SECONDS"><shadow type="math_number"><field name="NUM">0.1</field></shadow></value></block></next></block></statement></block></xml>'),workspace);}finally{Blockly.Events.enable();}
    updateCode();
    const structure=inspectProgramStructure();
    const code=generateBlocklyCode(false);
    await runProgram({runMode:'debug',playbackRate:8});
    const move=[...document.querySelectorAll('#toolbox category')].find(item=>item.getAttribute('name')==='小车移动');
    return {structure:structure.ok,code,log:document.querySelector('#actionLog').textContent,moveBlocks:move?[...move.querySelectorAll('block')].map(item=>item.getAttribute('type')):[]};
   });
   checks.push({test:'legacy-seconds-blocks',pass:legacySeconds.structure&&legacySeconds.code.includes('forwardSeconds(0.2)')&&legacySeconds.code.includes('turn("left", 0.1)')&&legacySeconds.log.includes('旧版作品兼容')&&['robot_move','robot_turn_left','robot_turn_right'].every(type=>legacySeconds.moveBlocks.includes(type)),state:legacySeconds});
  }
  if(name==='Blockly') {
   await page.evaluate(async()=>{await loadMission('patrol');Blockly.Events.disable();try{workspace.clear();Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom('<xml><block type="robot_start"><statement name="DO"><block type="robot_wait"><value name="SECONDS"><shadow type="math_number"><field name="NUM">10</field></shadow></value></block></statement></block></xml>'),workspace);}finally{Blockly.Events.enable();}updateCode();void runProgram({runMode:'debug'});});
   await page.waitForFunction(()=>activeRun);
   await page.evaluate(()=>{activeRun.done=activeRun.done.then(()=>new Promise(resolve=>setTimeout(resolve,150)));window.olderLoad=loadMission('warehouse');});
   await page.waitForTimeout(25);
   await page.evaluate(async()=>{await loadMission('campus');await window.olderLoad;});
   const title=await page.evaluate(()=>activeMission.title);
   checks.push({test:'latest-scene-wins-after-delayed-cancel',pass:title==='任务：校园配送',state:title});
  }

  if (name === 'Blockly') {
   await load('guangyangFinal1');
   const finalState = await page.evaluate(() => {
    const targets = missionAttempt.targetPackageIds || new Set();
    const distractors = missionAttempt.distractorPackageIds || new Set();
    const storage = activeMission.landmarks?.storage;
    const total = missionProgressSnapshot().total;
    for (const item of ensureMissionPackages()) if (targets.has(item.id) && storage) { item.x = storage[0]; item.z = storage[1]; }
    heldPackageId = null;
    evaluateMissionProgress({ allowComplete: false, announce: false });
    return { type: missionAttempt.spec.type, targetCount: targets.size, distractorCount: distractors.size, total, completed: missionProgressSnapshot().completed };
   });
   checks.push({test:'final-island-targets',pass:finalState.type==='composite'&&finalState.targetCount===1&&finalState.distractorCount===2&&finalState.completed>=finalState.targetCount,state:finalState});
  }

  checks.push({test:'no-page-errors',pass:errors.length===0,state:errors});
  const failures=checks.filter(item=>!item.pass);
  console.log(JSON.stringify({project:name,passed:checks.length-failures.length,total:checks.length,failures},null,2));
  if(failures.length)process.exitCode=1;
  await context.close();
 } finally {
  if(browser)await browser.close();
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
