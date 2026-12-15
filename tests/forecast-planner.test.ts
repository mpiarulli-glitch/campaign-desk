import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import {canPlanEmail,parseQuick,repeatDates} from "../src/lib/forecast-planner";

test("quick tasks recognize names, dates and durations without guessing between similar clients",()=>{
 const clients=[{name:"Swing Inn Cafe"},{name:"Guardian Plumbers"}];
 assert.deepEqual(parseQuick("Design Swing Inn email tomorrow 1.5h","2026-12-31","2026-12-31",clients),{client:"Swing Inn Cafe",date:"2027-01-01",notes:"Design Swing Inn email",hours:1.5});
 assert.equal(parseQuick("Review next steps 45 min","2026-12-15","2026-12-16",clients).hours,.75);
 assert.equal(parseQuick("Swing Inn email","2026-12-15","2026-12-16",[...clients,{name:"Swing Inn Bar"}]).client,"");
});
test("monthly repeats clamp February and resume the original day",()=>{
 assert.deepEqual(repeatDates("2028-01-31","monthly",3),["2028-01-31","2028-02-29","2028-03-31"]);
 assert.deepEqual(repeatDates("2026-12-31","weekly",2),["2026-12-31","2027-01-07"]);
 assert.throws(()=>repeatDates("2026-02-30","once",1));
 assert.throws(()=>repeatDates("2026-12-31","weekly",500));
});
test("only the two authorized users can access the integration on their own forecast",()=>{
 for(const actor of ["michael","kristine_turner","jack","carlos",null]){
 for(const person of ["michael","kristine_turner","jack","carlos"]){
 assert.equal(canPlanEmail(actor,person),actor===person&&["michael","kristine_turner"].includes(person));
 }}
});
test("forecast planner permissions, persistence and booking",async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"forecast-planner-"));
 const cwd=process.cwd();
 process.chdir(dir);
 const authPath=require.resolve("../src/lib/auth");
 const original=require.cache[authPath];
 let self:string|null="michael";
 require.cache[authPath]={exports:{isForecastAuthenticated:async()=>true,sessionUserSlug:async()=>self}} as NodeModule;
 t.after(()=>{require.cache[authPath]=original;process.chdir(cwd);fs.rmSync(dir,{recursive:true,force:true})});
 const {getDb,nowIso}=await import("../src/lib/db");
 const {savePlan,plannerFields,emailWork,loggedClients}=await import("../src/lib/forecast-work");
 const {GET,POST}=await import("../src/app/api/forecast/[person]/planner/route");
 const {getTask,recordTimeEntry,updateTask,deleteTask}=await import("../src/lib/forecast");
 const hub=await import("../src/lib/lifecycle-hub");
 const {currentPeriod}=await import("../src/lib/period");
 const period=currentPeriod();
 for(const slug of ["michael","kristine_turner","jack"]){
 getDb().prepare("INSERT INTO rev_clients (id,name,active,monthly_email_quota,email_owner,created_at,updated_at) VALUES(?,?,1,2,?,?,?)").run(slug,slug+" example",slug,nowIso(),nowIso());
 assert.ok(hub.addClientToHub(slug,null,"michael").ok);
 assert.ok(hub.addHubChecklistItem(slug,"automation","Welcome flow").ok);
 }
 const read=(person:string)=>GET(new Request("http://localhost/?period="+period),{params:Promise.resolve({person})});
 const write=(person:string,key:string)=>POST(new Request("http://localhost/",{method:"POST",body:JSON.stringify({hubKey:key,period,date:"2026-12-15",hours:1})}),{params:Promise.resolve({person})});
 const items=emailWork(self,self,period);
 const flow=items.find(i=>i.title==="Welcome flow")!;
 assert.ok(flow); assert.ok(items.every(i=>i.clientId===self));
 assert.equal(items.find(i=>i.key.startsWith("email:"))?.remaining,2);
 assert.equal((await read(self)).status,200);
 for(self of [null,"jack","carlos","kristine_turner"]){
 assert.equal((await read("michael")).status,403);
 assert.equal((await write("michael",flow.key)).status,403);
 }
 self="kristine_turner";
 assert.equal((await read(self)).status,200);
 assert.equal((await write(self,flow.key)).status,400);
 self="michael";
 const booked=await write(self,flow.key);
 assert.equal(booked.status,200);
 const {ids}=await booked.json();
 assert.equal((await write(self,flow.key)).status,400);
 assert.equal(emailWork(self,self,period).find(i=>i.key===flow.key)?.booked,1);
 updateTask(ids[0],{completed:true});
 assert.ok(emailWork(self,self,period).some(i=>i.key===flow.key));
 const batch=savePlan(self,self,{client:"Client",notes:"Review",cadence:"weekly",date:"2026-12-15",deadline:"2026-12-17",count:3,hours:1.5,importance:"high"});
 assert.equal(batch.length,3);
 assert.equal(getTask(batch[1])?.task_date,"2026-12-22");
 assert.equal(plannerFields(self,"2026-12-21").get(batch[1])?.deadline,"2026-12-24");
 assert.throws(()=>savePlan("jack","jack",{id:batch[0],importance:"low"}));
 savePlan(self,self,{id:batch[0],importance:"low",deadline:"2026-12-19"});
 recordTimeEntry(batch[0],.75,"mock","2026-12-15");
 updateTask(batch[0],{taskDate:"2026-12-16"});
 assert.deepEqual(loggedClients(self,"2026-12-14"),[{date:"2026-12-15",client:"Client",hours:.75}]);
 assert.equal(plannerFields(self,"2026-12-14").get(batch[0])?.importance,"low");
 deleteTask(batch[2]);
 assert.equal(getDb().prepare("SELECT * FROM forecast_planning WHERE task_id=?").get(batch[2]),undefined);
});
