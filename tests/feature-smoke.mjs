// Run npm run dev -- --hostname 127.0.0.1 --port 3168 before npm run test:ui.
// The browser uses synthetic in-memory API responses. No live API calls or external messages.
import { chromium } from 'playwright-core';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
const base = 'http://127.0.0.1:3168';
const id = randomUUID(),
  account_id = randomUUID();
const user = {
  id,
  email: 'tester@example.invalid',
  user_metadata: { full_name: 'Test Owner' },
};
const account = { id: account_id, name: 'QA', default_currency: 'INR' };
const db = {
  profiles: [
    {
      id,
      user_id: id,
      account_id,
      account_role: 'owner',
      role: 'admin',
      full_name: 'Test Owner',
      email: user.email,
    },
  ],
  accounts: [account],
  contacts: [{ id: randomUUID(), name: 'Test Customer', phone: '15550000100' }],
  message_templates: [
    {
      id: randomUUID(),
      name: 'test_hello',
      language: 'en_US',
      category: 'Utility',
      body_text: 'Hello',
      status: 'APPROVED',
      components: [{ type: 'BODY', text: 'Hello' }],
    },
  ],
};
const plan = {
  id: 'trial',
  name: 'Free trial',
  feature_ai: true,
  max_members: 3,
  max_automations: 10,
};
let total = 0;
const flows = [],
  agents = [];
(async () => {
  const schedules=process.env.ATIRA_SCHEDULES==='1';
  const costs=process.env.ATIRA_RETURNS==='1';
  const searchDemo=process.env.ATIRA_THREAD_SEARCH==='1';
  const showInsights=searchDemo||costs||schedules||process.env.ATIRA_SHOW_INSIGHTS==='1';
  const showCommerce=process.env.ATIRA_SHOW_COMMERCE==='1';
  const browser = await chromium.launch({ channel:'chrome', headless: !(showCommerce||showInsights), slowMo:showCommerce||showInsights?320:0 });
  try {
    const ctx = await browser.newContext({
      viewport: { width: 1380, height: showInsights?1120:900 },
    });
    await ctx.addCookies(
      ['atira_access_token', 'atira_id_token'].map((name) => ({
        name,
        value: 'local-fixture',
        url: base,
      }))
    );
    let platformModels = [];
    let selectedAssets;
    let workspacePolicy={enabled:true,current_ip:'192.0.2.18',allowed:[],mask_numbers:false};
    let shop=null,cartState='new'
    const commerceActions=[]
    const exportsSent=[]
    const linked=new Map()
    const regionField=randomUUID()
    const regionTargets={HubSpot:'region',Salesforce:'Region__c',Zoho:'Region','Google Sheets':'F'}
    const vendors=['HubSpot','Salesforce','Zoho','Google Sheets']
    let due=null,finance=null,refundState=null
    const stock={1234567890:{quantity:12,available:true}}
    const chat=randomUUID()
    let savedCost=null,meta=null
    db.agent_schedule=[];
    await ctx.route('**/*', async (r) => {
      const req = r.request(),
        url = new URL(req.url()),
        path = url.pathname;
      if (url.origin !== base) return r.abort();
      if (!path.startsWith('/api/')) return r.continue();
      const send = (json) => r.fulfill({ json });
      const method = req.method();
      const data = req.postData() ? JSON.parse(req.postData()) : {};
      if(path==='/api/broadcasts/returns'){
        if(method==='POST'){
          assert.equal(data.revision,savedCost?.revision??null)
          savedCost={amount:Number(data.amount),currency:data.currency,revision:randomUUID(),recorded_at:new Date().toISOString()}
          return send({saved:true})
        }
        const rows=[{currency_code:'INR',orders:24,gross:'38750.00',refunds:'1250.00',oldest_check:'2026-11-26T12:00:00Z'}]
        if(url.searchParams.get('days')==='30')rows.push({currency_code:null,orders:3})
        return send({spend:savedCost,connected:true,rows,meta})
      }
      if(path==='/api/commerce/connections'){
        if(method==='GET')return send({connections:[...linked.values()],available:vendors,fields:[{id:regionField,field_name:'Sales region'}]})
        const provider=data.provider, row=linked.get(provider)
        if(data.action==='connect')linked.set(provider,{provider,id:provider,destination:data.destination||'',pairs:[]})
        if(data.action==='createAll'||data.action==='syncAll'){
          assert.equal(data.confirm,provider)
          if(data.action==='createAll')assert.equal(data.domain,'example.invalid')
          row.batch={id:'run',operation:data.action,domain:data.domain,state:data.action==='createAll'?'Running':'Queued',scanned:1250,queued:1201}
        }
        if(data.action==='stopBatch'){assert.equal(data.batch,'run');row.batch.state='Stopped'}
        if(data.action==='rule'){assert.equal(data.custom[regionField],regionTargets[provider]);row.custom_map=data.custom;row.field_map=data.mapping;row.auto_domain=data.domain;return send({ok:true})}
        if(data.action==='create'){assert.deepEqual(data.ids,['buyer']);row.pairs=[{id:'batch',remote_id:'123',contact_id:'buyer',field_map:row.field_map,status:'Created'}];return send({queued:1})}
        if(data.action==='bulk'){assert.deepEqual(data.ids,['batch']);return send({queued:1})}
        if(data.action==='link')row.pairs=[{id:'link',contact_id:data.contact,remote_id:data.remote||data.contact,status:'Matched'}]
        if(data.action==='sync')row.pairs[0].status=({Matched:'Import',Import:'Export',Export:'Conflict'})[row.pairs[0].status]
        if(data.action==='remap'){row.pairs[0].custom_map=row.custom_map}
        if(data.action==='unlink')row.pairs=[]
        if(data.action==='disconnect')linked.delete(provider)
        return send({ok:true})
      }
      if(path==='/api/commerce/tools'){
        if(method==='GET')return send({contacts:[{id:'buyer',name:[...linked.values()].some(x=>x.pairs[0]?.status==='Import')?'Imported Buyer':'Test Buyer',email:'buyer@example.invalid'}],templates:[{id:'recovery',name:'cart_resume',language:'en',body:'Complete checkout {{1}}. Reply STOP to opt out.'}]})
        if(data.action==='export')exportsSent.push(data.target)
        if(data.action==='connect'||data.action==='sync'){shop.sync_due=new Date().toISOString();shop.inventory=stock;shop.synced_at=new Date().toISOString()}
        if(data.action==='schedule'){assert.equal(data.consent,true);due=new Date(Date.now()+3600000).toISOString()}
        if(data.action==='cancel')due=null
        if(data.action==='reconcile')finance={status:'PAID',total:'50.00',refunded:'0.00',currency:'INR',checked:new Date().toISOString(),refundable:true}
        if(data.action==='refund'){assert.equal(data.amount,'50.00');refundState='submitted'}
        return send({message:'QA · '+data.action+' complete'})
      }
      if(path==='/api/commerce'){
        if(method==='GET')return send({store:shop,threads:[{id:chat,contact:{name:'Buyer'}}],carts:[{id:'cart',conversation_id:chat,items:[{name:'Cup',quantity:2}],state:cartState,recovery_due:due,recovery_result:due?'scheduled':null,finance,refund_state:refundState,created_at:new Date().toISOString(),checkout_at:new Date(Date.now()-7200000).toISOString()}]})
        if(data.action==='import'){
          assert.equal(data.handle,'cup')
          return send({products:[{name:'Cup',variant:'1234567890',sku:'blue'}]})
        }
        commerceActions.push(data.action)
        if(data.action==='setup'){
          shop={catalog:data.catalog,shop:data.shop,products:data.products,revision:randomUUID()}
          return send({saved:true})
        }
        assert.equal(data.thread,chat)
        if(data.action==='checkout')cartState='waiting'
        if(data.action==='remind'){assert.equal(data.consent,true);cartState='reminded'}
        return send({sent:true})
      }
      if(path==='/api/account/members')return send({members:[{user_id:id,full_name:'Test Owner',role:db.profiles[0].account_role,email:user.email,joined_at:new Date().toISOString()}]});
      if(path==='/api/account/invitations')return send({invitations:[]});
      if(path==='/api/db/rpc/read_workspace_access')return send(workspacePolicy);
      if(path==='/api/db/rpc/save_workspace_access'){
        assert.equal(data.workspace,account_id);
        workspacePolicy={...workspacePolicy,mask_numbers:data.mask,allowed:data.networks};
        return send(null);
      }
      if(path==='/api/db/rpc/set_my_availability'){
        assert.deepEqual(Object.keys(data).sort(),['enabled','workspace']);
        db.agent_schedule[0].available=data.enabled;
        return send(null);
      }
      if(path==='/api/db/rpc/save_agent_schedule'){
        assert.equal(data.workspace,account_id);
        db.agent_schedule=[{account_id,user_id:data.member_id,skills:data.labels,available:data.enabled,
          zone:data.tz,capacity:data.max_load,weekdays:data.days,starts:data.start_min,ends:data.end_min}];
        return send(null);
      }
      if (path==='/api/ai/draft') {
        if(data.action==='summary')return send({draft:'Private test summary'})
        if(data.action==='shorten')return send({draft:'Short reply'})
        if(data.language==='Hindi'&&data.text==='Test reply')return send({draft:'जवाब'})
        return send({draft:'Test reply'})
      }
      if (path.startsWith('/api/ai/autoreply/')) {
        const row=db.conversations.find(c=>path.endsWith(c.id))
        if (!row) return r.fulfill({status:404,json:{}})
        if (method==='GET')return send({row,agent:'Ava',history:[]})
        assert.equal(data.revision,row.ai_revision)
        const take=data.action==='human'
        Object.assign(row,{ai_revision:row.ai_revision+1,status:data.action==='resolve'?'closed':'open',
          assigned_agent_id:take?id:null,ai_autoreply_disabled:take||data.action==='queue',
          ai_resume_at:take&&data.minutes?new Date(Date.now()+60000*data.minutes).toISOString():null})
        return send({row})
      }
      if (path === '/api/admin/me') return send({ isPlatformAdmin: true });
      if (path === '/api/admin/accounts') return send({ accounts: [], total: 0, plans: [], pageSize: 25 });
      if (path === '/api/admin/subscription-plans') return send({ plans: [], mode: 'disabled' });
      if (path === '/api/admin/ai-credit-packages') return send({ packages: [] });
      if (path === '/api/admin/ai-models/test') {
        assert.deepEqual(Object.keys(data).sort(), ['model', 'provider']);
        return send({ reply: 'We open at 10 AM.', tokens: 42, handoff: false });
      }
      if (path === '/api/admin/ai-models') {
        if (method === 'GET') return send({ models: platformModels });
        const { api_key, ...settings } = data;
        if (api_key !== 'sk-or-test') return r.fulfill({ status: 400, json: { error: 'Key rejected' } });
        platformModels = [{ ...settings, has_key: true }];
        return send({ verified: true });
      }
      if (path === '/api/auth/session')
        return send({ user, session: { user } });
      if (path === '/api/billing')
        return send({
          plan,
          subscription: {
            status: 'trialing',
            plan_id: 'trial',
            suspended_at: null,
            razorpay_subscription_id: null,
          },
          wabaId: '1234567890',
          plans: [],
          usage: { members: 1, automations: 0 },
          hadTrial: true,
          trialDaysLeft: 14,
          usable: true,
          canManage: true,
        });
      if (path === '/api/db/rpc/inbox_ad_sources') {
        assert.deepEqual(data, { workspace: account_id, days: 7 });
        return send([{ ad_id: '12345678901234567890', inbound_messages: 5, distinct_chats: 3,
          last_seen: new Date().toISOString(), recent_chat: id }]);
      }
      if (path.startsWith('/api/db/')) {
        const key = path.split('/').at(-1);
        if (method === 'HEAD')
          return r.fulfill({
            status: 200,
            headers: { 'content-range': '*/' + total },
          });
        const rows = (db[key] ??= []);
        let result = rows.filter((x) =>
          Array.from(url.searchParams.entries()).every(
            ([k, v]) =>
              !v.startsWith('eq.') ||
              x[k] === undefined ||
              String(x[k]) === v.slice(3)
          )
        );
        if (key === 'broadcast_recipients' && method === 'GET' && url.searchParams.has('limit')) {
          const start = Number(url.searchParams.get('offset') || 0)
          result = result.slice(start, start + Number(url.searchParams.get('limit')))
        }
        if (method === 'POST') {
          result = [data]
            .flat()
            .map((item) => ({
              id: randomUUID(),
              created_at: new Date().toISOString(),
              ...item,
            }));
          rows.push(...result);
        }
        if (method === 'PATCH')
          for (const row of result) Object.assign(row, data);
        if (method === 'DELETE')
          db[key] = rows.filter((x) => !result.includes(x));
        return send(
          req.headers()['accept']?.includes('object')
            ? (result[0] ?? null)
            : result
        );
      }
      if (path === '/api/flows/templates') return send({ templates: [] });
      if (path === '/api/flows' && method === 'POST') {
        const flow = {
          status: 'draft',
          ...data,
          id: randomUUID(),
          updated_at: new Date().toISOString(),
          is_active: false,
        };
        flows.push(flow);
        return send({ flow });
      }
      if (path === '/api/flows') return send({ flows });
      if (path.startsWith('/api/flows/'))
        return send({ flow: flows[0], nodes: [], edges: [] });
      if (path === '/api/automations' && method === 'POST') {
        const a = {
          ...data,
          id: randomUUID(),
          created_at: new Date().toISOString(),
        };
        (db.automations ??= []).push(a);
        return send({ automation: a });
      }
      if (path.startsWith('/api/automations/'))
        return send({ automation: db.automations[0], steps: [] });
      if (path === '/api/ai/agents' && method === 'POST') {
        const agent = { ...data, id: randomUUID() };
        agents.push(agent);
        return send({ agent });
      }
      if (path === '/api/ai/agents')
        return send({
          agents,
          models: [
            {
              provider: 'openai',
              model: 'gpt-4o-mini',
              input_credits_per_million: 5,
              output_credits_per_million: 10,
            },
          ],
        });
      if (path === '/api/ai/credits')
        return send({
          available_credits: 500,
          reserved_credits: 0,
          ledger: [],
          models: [
            {
              provider: 'openai',
              model: 'test',
              input_credits_per_million: 2,
              output_credits_per_million: 8,
            },
          ],
          packages: [
            { id: 'pack', name: 'Small', amount_paise: 5000, credits: 500 },
          ],
          payments_enabled: true,
        });
      if (path === '/api/meta/business-connect') {
        if (method === 'POST') return send({ choices: {
          messenger: [{id:'11',name:'Demo Page'}], instagram:[{id:'12',name:'Demo IG'}],
          whatsapp:[{wabaId:'21',id:'31',label:'Phone A'},{wabaId:'22',id:'32',label:'Phone B'}]
        }});
        if (method === 'PUT') {
          selectedAssets = data;
          return send({results:{messenger:{success:true},instagram:{success:true},whatsapp:{success:true}}});
        }
        return send({enabled:true,appId:'123',configId:'456',graphVersion:'v23.0'});
      }
      if (path === '/api/whatsapp/config') return send({connected:!!selectedAssets,phone_info:{display_phone_number:'Phone B'}});
      if (path === '/api/whatsapp/embedded-signup') return send({enabled:true, appId:'12345',configId:'54321',graphVersion:'v27.0'});
      return send({});
    });
    const p = await ctx.newPage();
    p.setDefaultTimeout(12000);
    if(showCommerce||showInsights)await p.addInitScript(()=>{
      document.addEventListener('DOMContentLoaded',()=>{
        const badge=document.createElement('div')
        badge.style.cssText='position:fixed;bottom:6px;right:8px;z-index:100000;background:#152036;color:white;padding:8px 16px;border-radius:8px;font:14px system-ui;pointer-events:none'
        badge.textContent='Atira QA · Simulated customers and providers'
        document.body.append(badge)
      })
    });
    p.on('pageerror', (e) => {
      process.exitCode = 1;
      console.log('PAGE ERROR', e.message.slice(0, 120));
    });
    const go = async (path) => {
      await p.goto(base + path, { timeout: 50000 });
      await p.waitForTimeout(1700);
    };
    const button = (name) =>
      p.getByRole('button', { name, exact: true }).first();
    const click = async (name) => button(name).click();
    const show = async () =>
      console.log(
        (await p.locator('body').innerText())
          .split('Test Owner')
          .at(-1)
          .slice(-450)
      );
    const exercise = async (name, fn) => {
      if(showInsights&&!name.startsWith(searchDemo?'thread search ':costs?'returns ':schedules?'recurring ':'advanced '))return;
      if(showCommerce&&!name.startsWith("commerce "))return;
      if(!showCommerce&&process.env.ATIRA_ALERTS_ONLY==='1'&&!/^(incoming, failed send|private notifications)/.test(name))return;
      try {
        await fn();
        console.log('PASS', name);
        if(showCommerce||showInsights)await p.waitForTimeout(8000);
      } catch (e) {
        process.exitCode = 1;
        console.log('FAIL', name, e.message.slice(0, 550));
        await show();
      }
    };
    await exercise('member shifts and skill configuration persist',async()=>{
      await go('/settings?tab=members');
      await p.getByLabel('Skills, separated by commas').fill('Hindi, sales, Hindi');
      await p.getByLabel(/Chat limit/).fill('8');
      await p.getByLabel('Shift start').fill('22:00');
      await p.getByLabel('Shift end').fill('06:00');
      await p.getByLabel('Sun',{exact:true}).uncheck();
      await p.getByLabel(/Available for new chats/).uncheck();
      await click('Save availability');
      await p.getByText('Routing settings saved').first().waitFor();
      await go('/settings?tab=members');
      assert.equal(await p.getByLabel('Skills, separated by commas').inputValue(),'hindi, sales');
      assert.equal(db.agent_schedule[0].capacity,8);
      assert.equal(db.agent_schedule[0].starts,1320);
      assert.equal(db.agent_schedule[0].ends,360);
      assert.equal(db.agent_schedule[0].available,false);
      assert.deepEqual(db.agent_schedule[0].weekdays,[1,2,3,4,5,6]);
    });
    await exercise('agent toggles only personal availability',async()=>{
      db.profiles[0].account_role='agent';
      try{
        await go('/settings?tab=members');
        await p.getByLabel(/Available for new chats/).check();
        assert.equal(await p.getByLabel('Skills, separated by commas').count(),0);
        await click('Save availability');
        await p.getByText('Routing settings saved').first().waitFor();
        assert.equal(db.agent_schedule[0].available,true);
        assert.equal(db.agent_schedule[0].capacity,8);
        await go('/settings?tab=security');
        await p.getByText(/Password/).first().waitFor();
        assert.equal(await p.getByLabel(/Mask contact phone/).count(),0);
      }finally{ db.profiles[0].account_role='owner'; }
    });
    await exercise('owner masking and IP policy persist',async()=>{
      await go('/settings?tab=security');
      await p.getByLabel(/Mask contact phone/).check();
      await p.getByLabel(/Allowed IP addresses/).fill('192.0.2.0/24');
      p.once('dialog',d=>d.accept());
      await button('Save workspace access').click({timeout:15000});
      await p.getByText('Workspace access saved').first().waitFor();
      await go('/settings?tab=security');
      assert(await p.getByLabel(/Mask contact phone/).isChecked());
      assert.equal(await p.getByLabel(/Allowed IP addresses/).inputValue(),'192.0.2.0/24');
    });
    await exercise('channel reporting, response target and daily export', async()=>{
      const previous=db.messages
      try{
        const sample={conversation_id:randomUUID(),sender_id:id,conversations:{channel:'instagram'},status:'sent'}
        db.messages=[{...sample,id:randomUUID(),sender_type:'agent',created_at:new Date(Date.now()-1000).toISOString()},{...sample,id:randomUUID(),sender_type:'customer',created_at:new Date(Date.now()-125000).toISOString()}]
        await go('/dashboard')
        await p.getByLabel('Report channel').selectOption('instagram')
        await p.locator('label').filter({hasText:/^Target/}).locator('select').selectOption('1')
        const target=p.getByText('Answered on time',{exact:true}).locator('..').locator('strong')
        await target.getByText('0%',{exact:true}).waitFor()
        await p.locator('label').filter({hasText:/^Target/}).locator('select').selectOption('5')
        assert.equal(await target.textContent(),'100%')
        await p.getByText('Daily activity',{exact:true}).click()
        const [file]=await Promise.all([p.waitForEvent('download'),click('Export daily CSV')])
        assert.equal(file.suggestedFilename(),'atira-daily-instagram-5min.csv')
        await p.getByLabel('Report channel').selectOption('messenger')
        assert(await p.getByRole('button',{name:'Export daily CSV'}).isDisabled())
      }finally{db.messages=previous}
    })
    await exercise('WhatsApp ad attribution and export', async () => {
      await go('/dashboard');
      await p.getByText('Click-to-WhatsApp ads', {exact:false}).first().click();
      const row = p.getByRole('row').filter({hasText:'12345678901234567890'});
      assert.deepEqual((await row.getByRole('cell').allTextContents()).slice(0,3), ['12345678901234567890','3','5']);
      assert.equal(await row.getByRole('link').getAttribute('href'), '/inbox?c=' + id);
      const [file] = await Promise.all([p.waitForEvent('download'), click('Export referrals')]);
      assert.equal(file.suggestedFilename(), 'atira-ad-referrals-7d.csv');
    });
    await exercise('login, recovery, invitations and mobile layout', async () => {
      const guest = await browser.newContext();
      try {
        const page = await guest.newPage();
        await guest.route('**/*', route => {
          const url = new URL(route.request().url());
          if (url.origin !== base) return route.abort();
          if (url.pathname === '/api/auth/login') return route.fulfill({status:401,json:{error:'Invalid login'}});
          return route.continue();
        });
        await page.goto(base + '/login', {timeout:50000});
        await page.getByRole('heading',{name:'Welcome back'}).waitFor();
        for (const [width,height] of [[1440,900],[390,844],[320,740]]) {
          await page.setViewportSize({width,height});
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
          if (process.env.ATIRA_PREVIEW) await page.addStyleTag({content:'nextjs-portal{display:none!important}'});
          if (process.env.ATIRA_PREVIEW) await page.screenshot({path:process.env.ATIRA_PREVIEW+'/login-'+width+'.png',fullPage:true});
        }
        await page.locator('#email').fill('login@example.invalid');
        await page.locator('#password').fill('example');
        await page.getByRole('button',{name:'Show password'}).click();
        assert.equal(await page.locator('#password').getAttribute('type'),'text');
        await page.getByRole('button',{name:'Hide password'}).click();
        assert.equal(await page.locator('#password').getAttribute('type'),'password');
        await page.getByRole('button',{name:'Sign in',exact:true}).click();
        await page.getByText('Invalid login',{exact:true}).waitFor({timeout:5000});
        assert.equal(await page.getByText('Forgot password?').getAttribute('href'),'/forgot-password');
        await page.goto(base+'/login?invite=sample%2Bcode');
        assert.equal(await page.getByText('Create account').getAttribute('href'),'/signup?invite=sample%2Bcode');
      } finally { await guest.close(); }
    });
    // An alert is emitted only after the dashboard establishes a baseline.
    // Wait for a completed message poll instead of assuming hydration speed.
    const alertPoll = async () => {
      const response=await p.waitForResponse(res=>{
        const u=new URL(res.url());
        return u.pathname==='/api/db/messages'&&u.searchParams.get('select')?.includes('content_text')&&res.ok()
      },{timeout:30000});
      await response.finished();
    };
    await exercise('incoming, failed send and assignment alerts', async () => {
      await go('/settings');
      await p.bringToFront();
      await alertPoll();
      const conversation_id = randomUUID();
      const message = {id:randomUUID(), conversation_id, sender_type:'customer', content_type:'text', content_text:'Synthetic incoming alert', created_at:new Date().toISOString()};
      (db.messages ??= []).push(message);
      const toast = text => p.locator('[data-sonner-toast]').filter({hasText:text}).first().waitFor({timeout:15000});
      await toast(message.content_text);
      const outbound = {...message,id:randomUUID(),sender_type:'agent',status:'sent'};
      db.messages.push(outbound);
      await alertPoll();
      outbound.status='failed';
      (db.notifications ??= []).push({id:randomUUID(),user_id:id,account_id,conversation_id,title:'Synthetic assignment',type:'conversation_assigned',created_at:new Date().toISOString()});
      await Promise.all([toast('Message delivery failed'),toast('Synthetic assignment')]);
      await ctx.grantPermissions(['notifications'],{origin:base});
      await p.evaluate(()=>localStorage.setItem('wacrm:browser-notifications','1'));
      await go('/settings');
      await alertPoll();
      await p.evaluate(()=>Object.defineProperty(document,'hasFocus',{value:()=>false}));
      db.messages.push({...message,id:randomUUID(),created_at:new Date().toISOString()});
      await p.waitForFunction(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        const notices = await registration?.getNotifications();
        return notices?.some(n => n.body.includes('Synthetic incoming alert'));
      },null,{timeout:18000});
      await p.evaluate(async()=>{for(const n of await (await navigator.serviceWorker.ready).getNotifications()) n.close()});
      db.messages=[]; db.notifications=[];
    });
    await exercise('private notifications and quiet hours survive reload', async () => {
      await ctx.grantPermissions(['notifications'],{origin:base});
      await p.evaluate(()=>localStorage.setItem('wacrm:browser-notifications','1'));
      await go('/settings?tab=profile');
      const toggle = name => p.getByRole('switch',{name});
      await toggle('Hide names and previews').click();
      await toggle('Quiet hours').click();
      await p.getByLabel('Until',{exact:true}).fill('22:00');
      await go('/settings?tab=profile');
      assert.equal(await toggle('Hide names and previews').getAttribute('aria-checked'),'true');
      await p.getByText('Matching times mute desktop alerts all day.',{exact:false}).waitFor();
      await click('Send test notification');
      await p.waitForFunction(async () => (await (await navigator.serviceWorker.ready).getNotifications())
        .some(n=>n.title==='Atira CRM' && n.body==='Test notification'));
      await p.evaluate(async()=>{for(const n of await (await navigator.serviceWorker.ready).getNotifications()) n.close()});
      await toggle('Quiet hours').click();
      await toggle('Hide names and previews').click();
    });
    await exercise('admin key save and reload', async () => {
      await go('/admin');
      const key = p.locator('#platform-key');
      await key.fill('invalid');
      await click('Save model');
      await p.getByText('Key rejected', { exact: true }).waitFor();
      assert.equal(await key.inputValue(), 'invalid');
      await key.fill('sk-or-test');
      await p.getByRole('switch').first().click();
      const original = await key.elementHandle();
      await click('Save model');
      await p.getByText(/saved and verified/).waitFor();
      assert.ok(await original.evaluate(el => el.isConnected));
      assert.equal(await key.inputValue(), '');
      await go('/admin');
      await p.getByText(/Key saved securely/).waitFor();
      await click('Test saved model');
      await p.getByText(/We open at 10 AM/).waitFor();
      assert.equal(await key.inputValue(), '');
      assert.equal(await p.getByRole('switch').first().getAttribute('aria-checked'), 'true');
    });
    const capture=async(name)=>{
      if(!process.env.ATIRA_INSIGHT_PREVIEW)return;
      await p.addStyleTag({content:'nextjs-portal{display:none!important}'})
      await p.screenshot({path:process.env.ATIRA_INSIGHT_PREVIEW+'/'+name+'.png',animations:'disabled'})
    }
    await exercise('returns automatic Meta spend and click attribution',async()=>{
      const id=randomUUID()
      const day='2026-11-22'
      db.broadcasts=[{id,account_id,status:'sent',name:'New arrivals',template_name:'new_collection',template_language:'en',created_at:day+'T12:00:00Z',total_recipients:1500,sent_count:1490,delivered_count:1450,read_count:1030,replied_count:125,failed_count:10}]
      meta={complete:true,reasons:[],checked:'2026-11-25T10:00:00Z',spend:{currency:'INR',amount:1250},url:250,quick:40,rate:25000/1450,perClick:5,buttons:[{day,type:'url_button',label:'View collection',count:250},{day,type:'unique_url_button',label:'View collection',count:193},{day,type:'quick_reply_button',label:'Talk to us',count:40}]}
      await go('/broadcasts/'+id)
      await click('Spend and Shopify conversions')
      const panel=p.getByRole('region',{name:'Meta analytics'})
      await panel.getByText('193',{exact:true}).waitFor()
      await p.getByText('30.00×').waitFor()
      await panel.evaluate(el=>el.scrollIntoView({block:'center'}))
      await capture('meta')
      const [dl]=await Promise.all([p.waitForEvent('download'),click('Export clicks')])
      const csv=await (await import('node:fs/promises')).readFile(await dl.path(),'utf8')
      assert(csv.includes('unique_url_button,193')&&csv.includes('quick_reply_button,40'))
      await p.getByLabel('Manual campaign spend').fill('2500')
      await click('Save spend')
      await p.getByText('15.00×').waitFor()
      await panel.getByText(/saved invoice overrides/).waitFor()
      meta={complete:false,reasons:['Another campaign used this template on the same UTC day.'],buttons:[]}
      await click('Refresh report')
      await panel.getByText(/Another campaign/).waitFor()
      assert.equal(await panel.getByText('193',{exact:true}).count(),0)
      await panel.evaluate(el=>el.scrollIntoView({block:'center'}))
      await capture('shared')
      await p.goto('about:blank')
      db.broadcasts=[];savedCost=null;meta=null
    })
    await exercise('returns spend validation, attribution windows, reload and export',async()=>{
      const id=randomUUID()
      db.broadcasts=[{id,account_id,status:'sent',name:'November collection',template_name:'member_update',template_language:'en',created_at:'2026-11-22T12:00:00Z',total_recipients:1500,sent_count:1490,delivered_count:1450,read_count:1030,replied_count:125,failed_count:10}]
      await go('/broadcasts/'+id)
      const panel=p.getByRole('region',{name:'Campaign returns'})
      await click('Spend and Shopify conversions')
      const amount=panel.getByLabel('Manual campaign spend')
      await amount.fill('-10')
      assert(await panel.getByRole('button',{name:'Save spend'}).isDisabled())
      await amount.fill('2500')
      await click('Save spend')
      await panel.getByText('15.00×').waitFor()
      await panel.evaluate(el=>el.scrollIntoView({block:'center'}))
      await capture('returns')
      const [dl]=await Promise.all([p.waitForEvent('download'),click('Export returns')])
      const csv=await (await import('node:fs/promises')).readFile(await dl.path(),'utf8')
      assert(csv.includes('37500,15.0000,104.1667'))
      await panel.getByLabel('Attribution window').selectOption('30')
      await panel.getByText(/3 orders await payment/).waitFor()
      assert.equal(await panel.getByText('15.00×').count(),0)
      await p.reload()
      await click('Spend and Shopify conversions')
      await panel.getByText('15.00×').waitFor()
      assert.equal(await amount.inputValue(),'2500')
      await p.goto('about:blank')
      db.broadcasts=[];savedCost=null
    })
    await exercise('recurring schedules persist local time and audience consent',async()=>{
      const tag=randomUUID()
      db.tags=[{id:tag,name:'Members · opted in',color:'#169989'}]
      await go('/automations/new')
      await p.getByPlaceholder('Untitled automation').fill('Member updates · Monday and Thursday')
      await p.getByText('Trigger',{exact:true}).first().click()
      await p.getByLabel('Trigger type',{exact:true}).selectOption('time_based')
      const panel=p.getByRole('region',{name:'Recurring schedule'})
      await panel.getByLabel('Local time').fill('10:30')
      await panel.getByLabel('Schedule time zone').selectOption('Asia/Kolkata')
      for(const day of ['Mon','Thu'])await panel.getByRole('button',{name:day,exact:true}).click()
      await panel.locator('select').last().selectOption(tag)
      await panel.getByRole('checkbox').check()
      await panel.evaluate(el=>el.scrollIntoView({block:'center'}))
      await capture('schedule')
      await click('Save Draft')
      await p.waitForURL('**/automations/*/edit')
      await p.getByText('Trigger',{exact:true}).first().click()
      await panel.getByRole('checkbox').waitFor()
      assert(await panel.getByRole('checkbox').isChecked())
      assert.deepEqual(db.automations.at(-1).trigger_config.days,[1,4])
      assert.equal(await panel.getByLabel('Local time').inputValue(),'10:30')
      await p.goto('about:blank')
      db.automations=[];db.tags=[]
    })
    await exercise('recurring follow-up audience counts and draft',async()=>{
      const source=randomUUID()
      db.broadcasts=[{id:source,status:'sent',name:'Member launch',created_at:'2026-11-22T12:00:00Z'}]
      db.broadcast_recipients=Array.from({length:700},(_,i)=>({id:randomUUID(),broadcast_id:source,contact_id:randomUUID(),status:i<200?'read':i<600?'delivered':'replied'}))
      await go('/broadcasts/new')
      await p.getByText('test_hello',{exact:true}).click()
      await click('Next')
      await p.getByText('Retarget a campaign',{exact:true}).click()
      await p.getByLabel('Source campaign').selectOption(source)
      const count=p.getByText('estimated recipients',{exact:true}).locator('..')
      await count.filter({hasText:'200'}).waitFor()
      for(const [key,n] of [['unread','400'],['responded','100'],['noReply','600']]){
        await p.getByLabel('Recipient segment').selectOption(key)
        await count.filter({hasText:n}).waitFor()
      }
      await p.getByRole('region',{name:'Retargeting audience'}).evaluate(el=>el.scrollIntoView({block:'center'}))
      await capture('retarget')
      await click('Next');await click('Next')
      await p.locator('input[placeholder]').first().fill('Member launch follow-up')
      await p.getByRole('button',{name:/Save as Draft/i}).click()
      await p.waitForTimeout(800)
      assert.deepEqual(db.broadcasts.at(-1).audience_filter.retarget,{source,segment:'noReply'})
      await p.goto('about:blank')
      db.broadcasts=[];db.broadcast_recipients=[]
    })
    await exercise('advanced automation groups and no-send preview',async()=>{
      await go('/automations/new')
      await p.getByPlaceholder('Untitled automation').fill('Pricing requests · business hours')
      await click('Add filter')
      await p.getByLabel('Value 1',{exact:true}).fill('pricing')
      await click('Add filter')
      await p.getByLabel('Filter 2',{exact:true}).selectOption('domain')
      await p.getByLabel('Value 2',{exact:true}).fill('example.com')
      await click('Add filter')
      await p.getByLabel('Filter 3',{exact:true}).selectOption('hours')
      await p.getByText('Test filters',{exact:true}).click()
      await p.getByLabel('Sample time UTC').fill('2026-01-05T06:30')
      await p.getByLabel('Sample message').fill('Can I get pricing for a team of ten?')
      await p.getByText('Would stop',{exact:true}).waitFor()
      await p.getByLabel('Filter logic').selectOption('any')
      await p.getByText('Would continue',{exact:true}).waitFor()
      await p.getByLabel('Filter logic').selectOption('all')
      await p.getByLabel('Sample email').fill('sales@example.com')
      await p.getByLabel('Sample company').fill('Sample Studio')
      await p.getByText('Would continue',{exact:true}).waitFor()
      await p.getByRole('region',{name:'Automation filters'}).evaluate(el=>el.scrollIntoView({block:'center'}))
      await capture('automation')
      await click('Save Draft')
      await p.waitForURL('**/automations/*/edit')
      await p.getByLabel('Value 1',{exact:true}).waitFor()
      assert.equal(await p.getByLabel('Value 1',{exact:true}).inputValue(),'pricing')
      const saved=db.automations.at(-1)
      assert.equal(saved.trigger_config.filters.rules.length,3)
      assert.equal(saved.trigger_config.filters.mode,'all')
      assert(!JSON.stringify(saved).includes('Sample Studio'))
      assert.equal(saved.is_active,false)
      await p.goto('about:blank')
      db.automations=[]
    })
    await exercise('advanced broadcast comparisons and template export',async()=>{
      db.broadcasts=Array.from({length:20},(_,i)=>{
        const date=new Date(Date.UTC(2026,10,i+1,10)).toISOString()
        return {id:randomUUID(),account_id,name:'November • '+(i+1),template_name:['winter_preview','cart_reminder','member_offer'][i%3],template_language:i%4?'en':'hi',created_at:date,updated_at:date,status:'sent',total_recipients:1000,sent_count:980,delivered_count:910+i*3,read_count:520+(i*39)%303,replied_count:100+(i*57)%252,failed_count:20}
      })
      await go('/broadcasts')
      await p.getByLabel('Campaign start date').fill('2026-11-11')
      await p.getByLabel('Campaign end date').fill('2026-11-20')
      await p.getByText(/Percentage-point change vs 2026-11-01/).waitFor()
      await click('Read / delivered')
      await p.getByText('Read ↓',{exact:true}).waitFor()
      await p.getByRole('heading',{name:'Campaign performance'}).evaluate(el=>el.scrollIntoView({block:'start'}))
      await capture('broadcasts')
      const [download]=await Promise.all([p.waitForEvent('download'),click('Export templates')])
      assert.equal(download.suggestedFilename(),'atira-templates.csv')
      const {readFile}=await import('node:fs/promises')
      const csv=await readFile(await download.path(),'utf8')
      assert(csv.includes('winter_preview')&&csv.includes('Read per delivered %'))
      await p.getByLabel('Campaign template').selectOption('cart_reminder')
      await p.getByText(/Daily breakdown · 4 campaigns/).waitFor()
      const campaign=db.broadcasts[0].id
      db.broadcast_recipients=Array.from({length:1000},(_,i)=>{
        const stamp=seconds=>new Date(Date.UTC(2026,10,1,10)+seconds*1000).toISOString()
        return {id:randomUUID(),broadcast_id:campaign,created_at:stamp(0),contact:db.contacts[0],status:i<100?'replied':i<520?'read':i<910?'delivered':i<980?'sent':'failed',sent_at:i<980?stamp(0):null,delivered_at:i<910?stamp(1+i%15):null,read_at:i<520?stamp(90+i*11):null,replied_at:i<100?stamp(300+i*60):null}
      })
      await go('/broadcasts/'+campaign)
      await p.getByText('Reply · 100 recorded',{exact:true}).waitFor()
      await p.getByRole('region',{name:'Receipt timing'}).evaluate(el=>el.scrollIntoView({block:'center'}))
      await capture('timing')
      const [timing]=await Promise.all([p.waitForEvent('download'),click('Export timing')])
      const timingCsv=await readFile(await timing.path(),'utf8')
      assert(timingCsv.includes('Reply')&&timingCsv.includes('3270'))
      db.broadcasts=[];db.broadcast_recipients=[]
    })
    await exercise('broadcast delivery holds, opt-outs and retry schedule',async()=>{
      const campaign=randomUUID(), now=new Date().toISOString();
      db.broadcasts=[{id:campaign,account_id,name:'Test delivery',template_name:'test',status:'sending',created_at:now,updated_at:now,total_recipients:3,failed_count:2,sent_count:0,read_count:0,replied_count:0,delivered_count:0}];
      db.broadcast_recipients=[
        {status:'failed',error_message:'Broadcast opt-out'},
        {status:'failed',dispatch_started_at:now},
        {status:'pending',retry_after:new Date(Date.now()+600000).toISOString(),retry_count:1}
      ].map(r=>({...r,id:randomUUID(),broadcast_id:campaign,contact:db.contacts[0],created_at:now}));
      await go('/broadcasts')
      await p.getByLabel('Campaign template').selectOption('test')
      await p.getByText(/Daily breakdown/).click()
      const [summary]=await Promise.all([p.waitForEvent('download'),click('Export campaigns')])
      assert.equal(summary.suggestedFilename(),'atira-campaigns.csv')
      await go('/broadcasts/'+campaign);
      await p.getByText(/1 delayed by Meta/).waitFor();
      await p.getByText(/1 in progress or awaiting/).waitFor();
      await p.getByText(/1 excluded by broadcast opt-out/).waitFor();
      await p.getByLabel('Recipient segment').selectOption('optout')
      assert.equal(await p.locator('tbody tr').count(),1)
      const [csv]=await Promise.all([p.waitForEvent('download'),p.getByRole('button',{name:/Export CSV/i}).click()])
      const {readFile}=await import('node:fs/promises')
      const exported=await readFile(await csv.path(),'utf8')
      assert.equal(exported.trim().split('\n').length,2)
      assert(exported.includes('Broadcast opt-out'))
      await p.getByLabel('Search recipients').fill('absent')
      assert(await p.getByRole('button',{name:/Export CSV/i}).isDisabled())
      db.broadcasts=[]; db.broadcast_recipients=[];
    });
    await exercise('commerce persistent connections and contact sync controls (simulated providers)',async()=>{
      await go('/commerce')
      for(const vendor of vendors){
        await click(vendor)
        if(vendor==='Google Sheets')await p.getByLabel('Spreadsheet ID').fill('test-spreadsheet-12345')
        await click('Connect '+vendor)
        await p.getByText('Automatic creation & field mapping',{exact:true}).click()
        await p.getByLabel('Field mapping for new links').selectOption('alternate')
        await p.getByLabel('Map Sales region').fill(regionTargets[vendor])
        await p.getByLabel('Automatic creation domain').fill('example.invalid')
        p.once('dialog',d=>d.accept())
        await click('Save sync rules')
        await p.getByText('Sync rules saved.').waitFor()
        await p.getByText('Bulk contact sync',{exact:true}).click()
        await click('Queue contact creation')
        await p.getByText(/Enter a domain or explicitly/).waitFor()
        await p.getByLabel('Batch email domain').fill('example.invalid')
        p.once('dialog',d=>d.accept())
        await click('Queue contact creation')
        await button('Stop scanning').waitFor()
        assert(await button('Queue contact creation').isDisabled())
        if(process.env.ATIRA_CONNECTOR_PREVIEW){
          await p.addStyleTag({content:'nextjs-portal{display:none!important}'})
          const panel=p.locator('section').filter({has:p.getByRole('heading',{name:'Two-way contact sync'})}).last()
          await p.setViewportSize({width:1380,height:1700})
          await panel.evaluate(el=>el.scrollIntoView({block:'center'}))
          await panel.screenshot({path:process.env.ATIRA_CONNECTOR_PREVIEW+'/'+vendor.replaceAll(' ','-')+'.png',animations:'disabled'})
          await p.setViewportSize({width:1380,height:900})
        }
        p.once('dialog',d=>d.accept())
        await click('Stop scanning')
        await p.getByText(/Create contacts · Stopped/).waitFor()
        await p.getByRole('checkbox',{name:/Test Buyer/}).check()
        p.once('dialog',d=>d.accept())
        await click('Create selected contacts')
        await p.getByText('Created',{exact:true}).first().waitFor()
        p.once('dialog',d=>d.accept())
        await click('Queue all links')
        await p.getByText(/Sync all links · Queued/).waitFor()
        p.once('dialog',d=>d.accept())
        await click('Sync visible links')
        await p.getByText(/Queued 1 contacts/).waitFor()
        await click('Unlink')
        await button('Unlink').waitFor({state:'hidden'})
        await p.getByLabel('Atira sync contact').selectOption('buyer')
        if(vendor!=='Google Sheets')await p.getByLabel('External contact ID').fill(vendor==='Salesforce'?'003000000000123':'1234')
        await click('Link and sync')
        await p.getByText('Matched',{exact:true}).waitFor()
        p.once('dialog',d=>d.accept())
        await click('Apply custom fields')
        await p.getByText('Sales region → '+regionTargets[vendor],{exact:true}).waitFor()
        for(const action of ['Import','Export','Conflict']){
          await click('Sync now')
          await p.getByText(action,{exact:true}).first().waitFor()
          if(action==='Import')await p.getByText('Imported Buyer',{exact:true}).first().waitFor()
        }
        await p.getByText(/Sync paused/).waitFor()
        await p.getByLabel('Conflicts only',{exact:false}).check()
        await p.getByLabel('Search linked contacts').fill('missing')
        await p.getByText('0 of 1 links',{exact:true}).waitFor()
        await p.getByLabel('Search linked contacts').fill('buyer@example.invalid')
        await click('Refresh links')
        await click('Unlink')
        await button('Unlink').waitFor({state:'hidden'})
      }
      await go('/commerce')
      for(const vendor of vendors){
        await click(vendor+' ✓')
        p.once('dialog',d=>d.accept())
        await click('Disconnect')
        await button('Connect '+vendor).waitFor()
      }
      assert.equal(linked.size,0)
    })
    await exercise('commerce setup, WhatsApp product, Shopify checkout and recovery review',async()=>{
      await go('/commerce')
      await p.getByLabel('Shopify domain').fill('fixture.myshopify.com')
      await p.getByLabel('Meta catalogue ID').fill('123456')
      await p.getByLabel('Webhook signing secret').fill('synthetic-test-only')
      await p.getByLabel('Shopify product handle').fill('cup')
      await click('Import variants')
      await p.getByText(/1 new variants/).first().waitFor()
      assert.equal(await p.getByLabel('Product name').inputValue(),'Cup')
      assert.equal(await p.getByLabel('Shopify variant ID').inputValue(),'1234567890')
      await p.getByLabel('Meta retailer ID').fill('cup-blue')
      await p.getByLabel('Shopify variant ID').fill('1234567890')
      await click('Save catalogue')
      await p.getByText('Shopify inventory and payments',{exact:true}).click()
      await p.getByLabel('Shopify Admin API token').fill('synthetic-test-only')
      p.once('dialog',d=>d.accept())
      await click('Connect inventory')
      await p.getByText('12 in stock').waitFor()
      await click('Sync stock now')
      await p.getByText('QA · sync complete').first().waitFor()
      await p.getByLabel('WhatsApp conversation').selectOption(chat)
      p.once('dialog',d=>d.accept())
      await click('Send product card')
      await p.getByText('Sent to WhatsApp',{exact:true}).first().waitFor()
      p.once('dialog',d=>d.accept())
      await click('Send checkout')
      await p.getByText('Automate one reminder',{exact:true}).click()
      await p.getByLabel('Recovery template').selectOption('recovery')
      p.once('dialog',d=>d.accept())
      await click('Schedule reminder')
      await click('Cancel reminder')
      await click('Recovery review (1)')
      p.once('dialog',d=>d.dismiss())
      await click('Send one reminder')
      assert.deepEqual(commerceActions,['setup','product','checkout'])
      p.once('dialog',d=>d.accept())
      await click('Send one reminder')
      await p.getByText('No carts due for review.').waitFor()
      await click('Show all carts')
      await p.getByText('Reminder sent',{exact:true}).waitFor()
      assert.deepEqual(commerceActions,['setup','product','checkout','remind'])
      cartState='ordered'
      await click('Refresh')
      await click('Reconcile payment')
      p.once('dialog',d=>d.accept('50.00'))
      await click('Refund full payment')
      await p.getByText('Refund · submitted').waitFor()
      assert.equal(await button('Refund full payment').count(),0)
      await p.getByText('Contact integrations',{exact:true}).click()
      await p.getByLabel('Export contact').selectOption('buyer')
      for(const [target,dest] of Object.entries({'HubSpot':'','Salesforce':'qa.my.salesforce.com','Zoho':'in','Google Sheets':'example_spreadsheet_id'})){
       await p.getByLabel('Destination service').selectOption(target)
       if(dest)await p.getByLabel('Destination identifier').fill(dest)
       await p.getByLabel('Connector access token').fill('synthetic-test-only')
       p.once('dialog',d=>d.accept())
       await click('Export contact')
       await p.waitForTimeout(500)
       assert.equal(exportsSent.at(-1),target)
       assert.equal(await p.getByLabel('Connector access token').inputValue(),'')
      }
    })
    await exercise('broadcast audience', async () => {
      await go('/broadcasts/new');
      await p.getByText('test_hello', { exact: true }).click();
      await click('Next');
      await p.waitForTimeout(700);
      await p.getByText('All Contacts', { exact: true }).waitFor();
      assert.equal(await button('Next').isDisabled(), true);
      total = 1;
      await go('/broadcasts/new');
      await p.getByText('test_hello', { exact: true }).click();
      await click('Next');
      await click('Next');
      await click('Next');
      await p.locator('input[placeholder]').first().fill('QA campaign');
      await p.getByRole('button', { name: /Save as Draft/i }).click();
      await p.waitForTimeout(700);
      assert.equal(db.broadcasts[0].status, 'draft');
    });
    await exercise('pipeline', async () => {
      await go('/pipelines');
      await click('Add Pipeline');
      await p.getByPlaceholder(/Enterprise Sales/).fill('Sales QA');
      await p
        .getByRole('dialog')
        .getByRole('button', { name: 'Create Pipeline' })
        .click();
      await p.waitForTimeout(800);
      assert(db.pipelines.find((x) => x.name === 'Sales QA'));
      assert(db.pipeline_stages.length >= 5);
      await click('Add Deal');
      await p.getByPlaceholder('Deal title').fill('QA Deal');
      await p
        .getByRole('dialog')
        .locator('select')
        .first()
        .selectOption({ label: 'Test Customer' });
      await click('Create Deal');
      await p.waitForTimeout(750);
      assert.equal(db.deals[0].title, 'QA Deal');
      await go('/pipelines');
      assert(db.pipeline_stages.length >= 5);
    });
    await exercise('automation draft', async () => {
      await go('/automations/new');
      await p.getByPlaceholder('Untitled automation').fill('Test Automation');
      await click('Save Draft');
      await p.waitForTimeout(900);
      assert(db.automations?.length);
      assert.equal(db.automations[0].is_active, false);
    });
    await exercise('flow draft', async () => {
      await go('/flows');
      await click('New flow');
      await p.getByPlaceholder(/Welcome menu/).fill('Test Flow');
      await click('Create blank flow');
      await p.waitForTimeout(1200);
      assert.equal(flows[0].name, 'Test Flow');
      await go('/flows');
      await p.getByText('Test Flow').first().waitFor();
    });
    await exercise('agent draft', async () => {
      await go('/agents');
      await click('New agent');
      await p.fill('#agent-name', 'Billing agent');
      await p.selectOption('#agent-provider', 'openrouter');
      assert.equal(await p.inputValue('#agent-model'), 'openai/gpt-oss-120b');
      await p.fill('#agent-key', 'sk-or-test');
      await p.selectOption('#agent-provider', 'openai');
      assert.equal(await p.inputValue('#agent-key'), '');
      await p.selectOption('#agent-key-source', 'platform');
      await p.fill('#agent-prompt', 'Offer a human handoff for billing.');
      await click('Create agent');
      await p.waitForTimeout(1100);
      assert.equal(agents[0].is_active, false);
      await go('/agents');
      await p.getByText('Billing agent', { exact: true }).first().waitFor();
      await click('Edit');
      assert.equal(
        await p.inputValue('#agent-prompt'),
        'Offer a human handoff for billing.'
      );
    });
    await exercise('trial to Meta', async () => {
      await go('/onboarding');
      await click('Continue with trial');
      await p.getByText('Connect your business', { exact: true }).waitFor();
      await click('Set up WhatsApp only');
      await p.getByRole('heading',{name:'WhatsApp Business Account and phone number'}).waitFor();
      await p.evaluate(() => { window.FB = {login: (callback,opts) => {window.signupOptions=opts;callback({})}}; });
      await click('Keep using WhatsApp Business app');
      assert.deepEqual(await p.evaluate(()=>window.signupOptions.extras),{version:'v4',featureType:'whatsapp_business_app_onboarding'});
      await click('Connect WhatsApp with Facebook');
      assert.equal(await p.evaluate(()=>window.signupOptions.extras.featureType),undefined);
      await click('Back to Page and Instagram');
      await click('Back to plans');
      await click('Continue with trial');
      await p.evaluate(() => { window.FB = {login: callback => callback({authResponse:{code:'fake'}})}; });
      await click('Continue with Facebook');
      const account = p.getByLabel('WhatsApp Business Account');
      await account.selectOption('21');
      const phone = p.getByLabel('WhatsApp number');
      await phone.selectOption('31');
      await account.selectOption('22');
      assert.equal(await phone.inputValue(), '');
      assert.equal(await phone.locator('option[value="31"]').count(), 0);
      await phone.selectOption('32');
      await click('Connect selected assets');
      await p.getByText('WhatsApp connected Phone B').waitFor();
      assert.deepEqual(selectedAssets,{messenger:'11',instagram:'12',whatsapp:'32',whatsapp_waba_id:'22'});
      await click('Continue to inbox');
      await p.getByText('Your workspace inbox').waitFor();
    });
    for (const channel of ['whatsapp','instagram','messenger']) await exercise('thread search '+channel,async()=>{
      const contact={...db.contacts[0],name:'Mira'}
      const conversation_id=randomUUID(),at=new Date().toISOString()
      db.conversations=[{id:conversation_id,account_id,contact_id:contact.id,contact,channel,user_id:id,unread_count:0,restricted_chat:false,status:'open',last_message_text:'Thanks for your help!',created_at:at,updated_at:at,last_message_at:at,ai_revision:0,ai_autoreply_disabled:false}]
      db.messages=['Hi, is my order ready?','Your order is ready for pickup.','Can I collect it tomorrow?','Yes, we open at 10.','Thanks for your help!'].map((content_text,i)=>({id:randomUUID(),conversation_id,content_type:'text',content_text,sender_type:i%2?'agent':'customer',created_at:new Date(Date.now()-(5-i)*60000).toISOString(),status:'delivered'}))
      await go('/inbox?c='+conversation_id)
      await click('Search this conversation')
      await p.getByLabel('Find message').fill('ORDER')
      await p.getByText('2 of 2',{exact:true}).waitFor()
      await click('Previous match')
      await p.locator('[aria-current="true"]').filter({hasText:'is my order ready'}).waitFor()
      await capture('search-'+channel)
      await p.getByLabel('Message sender',{exact:true}).selectOption('agent')
      await p.getByText('1 of 1',{exact:true}).waitFor()
      await p.getByLabel('Message type',{exact:true}).selectOption('video')
      await p.getByText('No matches',{exact:true}).waitFor()
      await p.getByLabel('Find message').press('Escape')
      assert.equal(await p.getByLabel('Find message').count(),0)
      await p.goto('about:blank')
      db.messages=[];db.conversations=[]
    })
    for (const channel of ['whatsapp','instagram','messenger']) await exercise('reply controls '+channel,async()=>{
      db.whatsapp_config=[{account_id,status:'connected'}]
      const contact={...db.contacts[0],name:'Mira'}
      const conversation_id=randomUUID(),at=new Date().toISOString()
      db.conversations=[{id:conversation_id,account_id,contact_id:contact.id,contact,channel,user_id:id,unread_count:0,restricted_chat:false,status:'open',last_message_text:'Support test',created_at:at,updated_at:at,last_message_at:at,ai_revision:0,ai_autoreply_disabled:false}]
      db.messages=[{id:randomUUID(),conversation_id,content_type:'text',content_text:'Support test',sender_type:'customer',created_at:at,status:'delivered'}]
      await go('/inbox?c='+conversation_id)
      if (channel==='whatsapp') {
        await p.getByLabel('Favorite Mira',{exact:true}).click()
        await p.getByLabel('Favorites only').click()
        await p.getByLabel('Chat order').selectOption('oldest')
        await p.getByText(/Saved views and dates/).click()
        await p.getByLabel('View name').fill('Important')
        await click('Save view')
        await go('/inbox?c='+conversation_id)
        await p.getByText(/Saved views and dates/).click()
        await click('Important')
        assert.equal(await p.getByLabel('Chat order').inputValue(),'oldest')
        assert.equal(await p.getByLabel('Favorite Mira',{exact:true}).getAttribute('aria-pressed'),'true')
        await p.getByLabel('Delete view Important').click()
        await p.getByText(/Saved views and dates/).click()
        for (const restricted of [true,false]) {
          await p.getByRole('button',{name:'Open', exact:true}).last().click();
          p.once('dialog', dialog=>dialog.accept());
          await p.getByText(restricted?'Restrict inbox access':'Restore workspace access',{exact:true}).click();
          await p.getByText('Restricted',{exact:true}).waitFor({state:restricted?'visible':'hidden'});
          assert.equal(db.conversations[0].restricted_chat,restricted);
        }
      }
      const region=p.getByRole('region',{name:'Reply mode'})
      const action=name=>region.getByRole('button',{name,exact:true}).click()
      await region.getByText('AI agent · Ava').waitFor()
      await region.getByLabel('Resume AI after takeover').selectOption('15')
      await action('Human')
      await region.getByText(/Auto-resume around/).waitFor()
      await p.getByTitle('Draft a reply with AI').click()
      await p.locator('textarea').filter({visible:true}).first().waitFor()
      await p.waitForFunction(()=>Array.from(document.querySelectorAll('textarea')).some(el=>el.value==='Test reply'))
      if(process.env.ATIRA_QA_PREVIEW && channel==='whatsapp'){
        await p.locator('[data-sonner-toast]').first().waitFor({state:'hidden',timeout:10000})
        await p.screenshot({path:process.env.ATIRA_QA_PREVIEW})
      }
      await action('Cancel timer')
      await region.getByLabel('Resume AI after takeover').waitFor()
      await p.getByTitle('More',{exact:true}).click()
      await p.getByText('AI editor and summary',{exact:true}).click()
      await click('Summarize chat')
      await p.getByText('Private test summary',{exact:true}).waitFor()
      await p.getByLabel('Dismiss summary').click()
      await p.getByTitle('More',{exact:true}).click()
      await p.getByText('AI editor and summary',{exact:true}).click()
      await p.getByLabel('Edit draft with AI').selectOption('shorten')
      await click('Undo AI edit')
      await p.getByTitle('More',{exact:true}).click()
      await p.getByText('AI editor and summary',{exact:true}).click()
      await p.getByLabel('Translate draft into').selectOption('Hindi')
      await p.waitForFunction(()=>Array.from(document.querySelectorAll('textarea')).some(el=>el.value==='जवाब'))
      assert.equal(db.messages.length,1)
      await action('Queue')
      await region.getByText('Awaiting human').waitFor()
      await action('AI')
      await region.getByText('AI agent · Ava').waitFor()
      await action('Resolve')
      await action('Reopen')
      await action('Handover history')
      await region.getByText('Recent handovers').waitFor()
      if(channel==='instagram'){
        await p.setViewportSize({width:390,height:844})
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true)
        await p.setViewportSize({width:1380,height:900})
      }
    })
    await exercise('billing sections', async () => {
      await go('/settings?tab=billing');
      await click('AI wallet');
      await p.selectOption('select[aria-label="Credit package"]', 'pack');
      assert.equal(
        await p.getByRole('button', { name: /Pay ₹50/ }).isEnabled(),
        true
      );
      await click('WhatsApp billing');
      assert.equal(
        await p
          .getByRole('link', { name: /Manage payment method/ })
          .getAttribute('href'),
        'https://business.facebook.com/billing_hub'
      );
      await click('Subscription');
      await p.getByRole('radio', { name: /Yearly/ }).click();
    });
  } finally {
    await browser.close();
  }
})();
