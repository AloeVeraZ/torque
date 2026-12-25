'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');

test('Robot names are comparable across case and Unicode forms without changing display names',async()=>{
  const {nameKey,nameProblem}=await import('../web/robot-names.js');
  for(const name of ['2026 Competitor','A.B. Practice','Café','Café 🦾','用例','Torque 2','Resettable','auxiliary'])
    assert.equal(nameProblem(name),'',name);
  assert.equal(nameKey(' CAFE\u0301. '),nameKey('Café'));
  assert.equal(nameKey('ＲＯＢＯＴ'),nameKey('Robot'));
});

test('Reject the names Chrome will not make a folder for, but not a folder already saved with one',async()=>{
  const {nameProblem}=await import('../web/robot-names.js');
  for(const name of ['~Bot','Bot~','a.lnk','a.url','a.SCF','a.{x}','CLOCK$','Bot\u200e','Bot\u200b','So\u00adft','👨\u200d💻','Bot\u0085x','Bot\uffff']){
    assert.ok(nameProblem(name),JSON.stringify(name));
    assert.equal(nameProblem(name,true),'',JSON.stringify(name));
  }
  for(const name of ['🤖','1.0','a~b','a.local','clock','url'])assert.equal(nameProblem(name),'',name);
  assert.ok(nameProblem('A/B',true));
});

test('Reject reserved, hidden, ambiguous and non-portable robot folder names',async()=>{
  const {nameProblem}=await import('../web/robot-names.js');
  for(const name of [null,'','  ','.','..','.hidden','Bad.',' Trim','End ','A'.repeat(41),'A/B','A\\B','X\u0000',
    'Robot:','A?B','A*','A|','A<B','A>B','A"B','／','\ud800','cOn','AUX.txt','prn','Nul .json','COM¹','LPT9',
    'STaRtEr Mecanum DEMO','RESET','Torque.json','Torque Autosave.json','Torque Models'])
    assert.ok(nameProblem(name),JSON.stringify(name));
});
