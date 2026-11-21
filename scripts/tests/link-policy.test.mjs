import test from 'node:test'
import assert from 'node:assert/strict'
import {normalizeStartConfig,needsRegistrationRestart,safeReason,applyCredentialUpdate,shouldRetryRegistration,hasPairedIdentity,transientRecoveryDelayMs,recoveryStreakAfterClose,isTransientClose,RECOVERY_BACKOFF_MS,STABLE_CONNECTION_SECONDS,delayAfterNetworkHint,NETWORK_HINT_WINDOW_MS,NETWORK_HINT_RETRY_MS} from '../link-policy.mjs'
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

test('Baileys v7 pair-success leaves registered=false but adds a paired identity',()=>{
 const target={registered:false,registrationId:12}
 const update={me:{id:'test@s.whatsapp.net'},account:{signature:'test'},signalIdentities:[{test:true}],registrationId:13}
 assert.equal(applyCredentialUpdate(target,update),true)
 assert.equal(target.registrationId,13)
 assert.deepEqual(target.me,update.me)
 assert.equal(target.registered,false)
 assert.equal(hasPairedIdentity(target),true)
 assert.equal(hasPairedIdentity({me:{id:'test@s.whatsapp.net'}}),false)
 assert.equal(hasPairedIdentity({account:{},signalIdentities:[{test:true}]}),false)
 assert.throws(()=>applyCredentialUpdate(target,null))
})
test('only one post-515 reconnect with confirmed stored registration',()=>{
 assert.equal(shouldRetryRegistration(515,true,false),true)
 for (const args of [[515,false,false],[515,true,true],[401,true,false],[408,true,false]]) {
   assert.equal(shouldRetryRegistration(...args),false)
 }
})

test('transient recovery never terminates: backoff rises and is capped at 60 s',()=>{
 for (const code of [408,428,503,-1]) {
   assert.deepEqual([0,1,2,3,4,5,50,1000].map(n=>transientRecoveryDelayMs(code,true,n)),
     [2000,5000,10000,30000,60000,60000,60000,60000])
 }
 assert.equal(RECOVERY_BACKOFF_MS.at(-1),60000)
})
test('recovery is refused for unpaired, logged-out, replaced, bad-session and invalid input',()=>{
 for(const [code,paired,failures] of [[408,false,0],[428,false,0],[401,true,0],[403,true,0],[411,true,0],[515,true,0],[500,true,6],[440,true,99],[428,true,-1],[428,true,1.5],[428,'yes',0]]) {
   assert.equal(transientRecoveryDelayMs(code,paired,failures),null,String([code,paired,failures]))
 }
 assert.equal(isTransientClose(401),false)
 assert.equal(isTransientClose(440),false)
 assert.deepEqual([0,1,2,3,4,5,6].map(n=>transientRecoveryDelayMs(500,true,n)),[5000,10000,30000,60000,60000,60000,null])
 assert.equal(transientRecoveryDelayMs(440,true,0),5000)
 assert.equal(transientRecoveryDelayMs(500,false,0),null)
 assert.equal(transientRecoveryDelayMs(777,true,0),5000)
 assert.equal(safeReason(500),'server_error_or_bad_session')
})
test('a stable connection resets the failure streak; short ones do not',()=>{
 assert.equal(STABLE_CONNECTION_SECONDS,300)
 assert.equal(recoveryStreakAfterClose(4,300),0)
 assert.equal(recoveryStreakAfterClose(4,1944),0)
 assert.equal(recoveryStreakAfterClose(4,299),4)
 assert.equal(recoveryStreakAfterClose(4,0),4)
 assert.equal(recoveryStreakAfterClose(-3,0),0)
 assert.equal(recoveryStreakAfterClose(2,NaN),2)
})
test('simulated flapping network: 100 consecutive short closes never become terminal',()=>{
 let streak=0, last=0
 for(let i=0;i<100;i++){
   const before=recoveryStreakAfterClose(streak,5)
   const delay=transientRecoveryDelayMs(428,true,before)
   assert.notEqual(delay,null)
   assert.ok(delay>=last||delay===60000)
   last=delay; streak=before+1
 }
 assert.equal(last,60000)
})

test('after a network-available hint the retry wait is capped for 2 minutes only',()=>{
 assert.equal(NETWORK_HINT_RETRY_MS,5000)
 assert.equal(delayAfterNetworkHint(60000,0),5000)
 assert.equal(delayAfterNetworkHint(60000,NETWORK_HINT_WINDOW_MS-1),5000)
 assert.equal(delayAfterNetworkHint(60000,NETWORK_HINT_WINDOW_MS),60000)
 assert.equal(delayAfterNetworkHint(60000,Number.MAX_SAFE_INTEGER),60000)
 assert.equal(delayAfterNetworkHint(2000,0),2000)       // never lengthens a short wait
 assert.equal(delayAfterNetworkHint(60000,-5),60000)    // clock went backwards: no shortcut
 assert.equal(delayAfterNetworkHint(NaN,0),2000)        // invalid input falls back safely
})
