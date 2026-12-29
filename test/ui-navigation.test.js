const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const h=fs.readFileSync(require('node:path').join(__dirname,'../ui/hud.html'),'utf8');
test('one instance of each control and valid HUD script',()=>{
  const markup=h.split('<script>')[0];
  const ids=[...markup.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(ids).size,ids.length);
  const js=h.match(/<script>([\s\S]*?)<\/script>/)[1];
  new vm.Script(js);
  for(const m of js.matchAll(/document\.getElementById\('([^']+)'\)/g)) assert.ok(ids.includes(m[1]),m[1]);
  assert.ok(markup.indexOf('id="emergencyBtn"')<markup.indexOf('role="tablist"'));
  for(const view of ['assistant','activity','settings']){
    assert.match(markup,new RegExp('id="tab-'+view+'" aria-controls="panel-'+view+'"'));
    assert.match(markup,new RegExp('id="panel-'+view+'" aria-labelledby="tab-'+view+'"'));
  }
});
test('navigation isolates panels, retains state and supports keyboard',()=>{
  const panels={};
  const tabs=['assistant','activity','settings'].map(name=>{
    const attrs={ 'aria-controls':'panel-'+name };
    panels[attrs['aria-controls']]={hidden:false};
    return { id:'tab-'+name, attrs, tabIndex:0, events:{}, setAttribute(k,v){attrs[k]=v;}, getAttribute(k){return attrs[k];}, addEventListener(k,v){this.events[k]=v;}, focus(){this.focused=true;} };
  });
  const doc={querySelectorAll(q){return q==='.view-tab'?tabs:[];},getElementById(id){return panels[id];}};
  const start=h.indexOf('      // UI navigation only.');
  const end=h.indexOf('      updateStatusUI();',start);
  vm.runInNewContext(h.slice(start,end),{document:doc,location:{hash:''}});
  assert.equal(panels['panel-assistant'].hidden,false);
  assert.equal(panels['panel-settings'].hidden,true);
  tabs[0].events.keydown({key:'ArrowRight',preventDefault(){}});
  assert.equal(panels['panel-assistant'].hidden,true);
  assert.equal(panels['panel-activity'].hidden,false);
  assert.equal(tabs[1].attrs['aria-selected'],'true');
  assert.equal(tabs[1].focused,true);
  tabs[2].events.click();
  assert.equal(panels['panel-settings'].hidden,false);
  assert.equal(panels['panel-activity'].hidden,true);
});
