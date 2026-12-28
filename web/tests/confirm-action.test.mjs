import assert from "node:assert/strict";
import test from "node:test";
import { confirmAction } from "../lib/confirmAction.ts";

// A DOM double checks the action contract without needing a running web server.
class Element {
  children=[];
  dataset={};
  append(...items){this.children.push(...items);}
  setAttribute(name,value){this[name]=value;}
  showModal(){this.open=true;}
  remove(){this.removed=true;}
  close(value=""){this.returnValue=value;this.open=false;this.onclose();}
}
for (const action of ["Cancel","Escape","Confirm"]) {
  test("dispatch confirmation / "+action,async t=>{
    const body=new Element();
    globalThis.document={body,createElement:()=>new Element()};
    t.after(()=>{delete globalThis.document;});
    const pending=confirmAction("Sign out?","Unsaved <draft>","Sign out");
    const dialog=body.children[0];
    const [heading,details,footer]=dialog.children;
    assert.equal(dialog.open,true);
    assert.equal(heading.id,dialog["aria-labelledby"]);
    assert.equal(details.id,dialog["aria-describedby"]);
    assert.equal(details.textContent,"Unsaved <draft>");
    const [cancel,confirm]=footer.children;
    assert.equal(cancel.autofocus,true);
    if(action==="Escape") dialog.close();
    else if(action==="Cancel") cancel.onclick();
    else confirm.onclick();
    assert.equal(await pending,action==="Confirm");
    assert.equal(dialog.removed,true);
  });
}
