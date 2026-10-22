import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {ConnectionController, normalizePhone, publicState} from '../connection-controller.mjs'

function engine(root, registered=false) {
  const events=new EventEmitter()
  const actions={requestCount:0,saveCount:0,closeCount:0}
  const controller=new ConnectionController({
    root,
    authFactory:async()=>({state:{creds:{registered}},saveCreds:async()=>actions.saveCount++}),
    socketFactory:async()=>({
      ev:events,ws:{close:()=>actions.closeCount++},
      requestPairingCode:async()=>{actions.requestCount++;return 'ABCD-1234'}
    })
  })
  return {controller,events,actions}
}
const createTemp=()=>mkdtemp(path.join(tmpdir(),'single-v89-'))
test('validates E164 digits without retaining number in report',()=>{
 assert.equal(normalizePhone('923001234567'),'923001234567')
 for(const n of ['+923001234567','00923001234567','12','92300 1234567',null]) assert.throws(()=>normalizePhone(n))
 assert.equal(JSON.stringify(publicState({status:'idle',paired:false,pairingCode:'SECRET'})).includes('SECRET'),false)
})
test('requires pairing consent and produces redacted status',async()=>{
 const root=await createTemp()
 try {
  const {controller,actions,events}=engine(root)
  await assert.rejects(controller.start({phone:'923001234567'}),/consent/)
  assert.equal(actions.requestCount,0)
  await controller.start({phone:'923001234567',consent:true})
  assert.equal(actions.requestCount,1)
  assert.equal(controller.diagnostics().status,'awaiting-pairing')
  assert.equal(JSON.stringify(controller.diagnostics()).includes('923001234567'),false)
  assert.equal(controller.consumePairingCode(),'ABCD-1234')
  assert.equal(controller.consumePairingCode(),null)
  events.emit('connection.update',{connection:'open'})
  assert.equal(controller.diagnostics().connected,true)
  await assert.rejects(controller.start({phone:'923001234567',consent:true}),/already active/)
  controller.stop()
  assert.equal(actions.closeCount,1)
 }finally{await rm(root,{recursive:true,force:true})}
})
test('registered state does not request a new code; close reports numeric status',async()=>{
 const root=await createTemp()
 try {
  const {controller,actions,events}=engine(root,true)
  await controller.start({phone:'923001234567',consent:true})
  assert.equal(actions.requestCount,0)
  events.emit('connection.update',{connection:'close',lastDisconnect:{error:{output:{statusCode:428}}}})
  assert.equal(controller.diagnostics().lastDisconnectCode,428)
  assert.equal(controller.diagnostics().status,'disconnected')
 }finally{await rm(root,{recursive:true,force:true})}
})
test('old generation events cannot mutate a stopped controller',async()=>{
 const root=await createTemp()
 try {
  const {controller,events}=engine(root)
  await controller.start({phone:'923001234567',consent:true})
  controller.stop()
  events.emit('connection.update',{connection:'open'})
  assert.equal(controller.diagnostics().status,'stopped')
 }finally{await rm(root,{recursive:true,force:true})}
})
