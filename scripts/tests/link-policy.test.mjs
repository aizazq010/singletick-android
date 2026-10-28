import test from 'node:test'
import assert from 'node:assert/strict'
import {normalizeStartConfig,needsRegistrationRestart,safeReason,applyCredentialUpdate,shouldRetryRegistration} from '../link-policy.mjs'
test('explicit mode and digits only',()=>{
  assert.deepEqual(normalizeStartConfig({mode:'resume'}),{mode:'resume'})
  assert.deepEqual(normalizeStartConfig({mode:'link',phone:'923001234567'}),{mode:'link',phone:'923001234567'})
  for(const input of [{mode:'link',phone:'+923001234567'},{mode:'link',phone:'123'},{mode:'link',phone:''},{mode:'oops',phone:'923001234567'},null,{}]) {
    assert.throws(()=>normalizeStartConfig(input))
  }
})
test('registration restart requires registered credentials and 515',()=>{
 assert.equal(needsRegistrationRestart(515,true),true)
 for(const args of [[515,false],[428,true],[401,true],[408,true]]) assert.equal(needsRegistrationRestart(...args),false)
})
test('disconnect reasons are bounded and non-sensitive',()=>{
 assert.equal(safeReason(401),'logged_out')
 assert.equal(safeReason(408),'connection_timeout')
 assert.equal(safeReason(428),'connection_closed')
 assert.equal(safeReason(515),'registration_restart')
 assert.equal(safeReason(999),'connection_closed')
})

// The QR research mode never needs or stores a phone number.
test('QR mode accepts no phone number', () => {
  assert.deepEqual(normalizeStartConfig({mode:'qr'}), {mode:'qr'})
})

test('pair-success credential payload is merged before auth storage writes',()=>{
 const target={registered:false,registrationId:12}
 const update={registered:true,me:{id:'test@s.whatsapp.net'},registrationId:13}
 assert.equal(applyCredentialUpdate(target,update),true)
 assert.equal(target.registrationId,13)
 assert.deepEqual(target.me,update.me)
 assert.equal(target.registered,true)
 assert.throws(()=>applyCredentialUpdate(target,null))
})
test('only one post-515 reconnect with confirmed stored registration',()=>{
 assert.equal(shouldRetryRegistration(515,true,false),true)
 for (const args of [[515,false,false],[515,true,true],[401,true,false],[408,true,false]]) {
   assert.equal(shouldRetryRegistration(...args),false)
 }
})
