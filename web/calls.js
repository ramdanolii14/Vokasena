import {random} from './vault.js'

const $ = id => document.getElementById(id)
export function calls(client, error) {
  let active
  const send = (c,type,sdp) => client.send(c.peer,{type,call:c.id,video:c.video,sdp},null,2)
  function end(tell=true) {
    const c = active
    if (!c) return
    active = null
    clearTimeout(c.timeout)
    if (tell) send(c,'hang').catch(error)
    c.pc?.close()
    c.stream?.getTracks().forEach(t=>t.stop())
    $('self').srcObject = $('remote').srcObject = null
    $('call').close()
  }
  function show(peer,id,video,offer) {
    active = {peer,id,video,offer,timeout:setTimeout(()=>end(),60000)}
    $('caller').textContent = peer.name
    $('phase').textContent = offer ? (video ? 'Video masuk' : 'Telepon masuk') : 'Memanggil…'
    $('answer').hidden = !offer
    $('mute').hidden = !!offer
    $('mute').textContent = 'Bisukan'
    $('remote').hidden = $('self').hidden = !video
    $('call').showModal()
    return active
  }
  async function prepare(c) {
    const stream = await navigator.mediaDevices.getUserMedia({audio:true,video:c.video})
    if (c !== active) { stream.getTracks().forEach(t=>t.stop()); return }
    c.stream = $('self').srcObject = stream
    const pc = c.pc = new RTCPeerConnection({iceServers:client.me.ice})
    pc.ontrack = e => { if (active===c) $('remote').srcObject = e.streams[0] }
    pc.onconnectionstatechange = () => {
      if (active !== c) return
      if (pc.connectionState === 'connected') {
        clearTimeout(c.timeout)
        $('phase').textContent = 'Terhubung'
      }
      if (['failed','closed'].includes(pc.connectionState)) end()
    }
    stream.getTracks().forEach(t=>pc.addTrack(t,stream))
    if (c.offer) await pc.setRemoteDescription({type:'offer',sdp:c.offer})
    await pc.setLocalDescription(c.offer ? await pc.createAnswer() : await pc.createOffer())
    // Bundle gathered candidates into one encrypted signaling packet.
    if (pc.iceGatheringState !== 'complete') await new Promise(resolve=>{
      const timer = setTimeout(resolve,6000)
      pc.onicegatheringstatechange = ()=>{
        if (pc.iceGatheringState === 'complete') {clearTimeout(timer); resolve()}
      }
    })
    if (active===c) await send(c,c.offer ? 'answer' : 'offer',pc.localDescription.sdp)
  }
  function failed(e) { end(); error(e) }
  $('answer').onclick = ()=>{
    $('answer').hidden = true
    $('mute').hidden = false
    $('phase').textContent = 'Menyambungkan…'
    prepare(active).catch(failed)
  }
  $('hang').onclick = ()=>end()
  $('call').oncancel = ()=>end()
  $('mute').onclick = ()=>{
    const t = active?.stream?.getAudioTracks()[0]
    if (t) { t.enabled = !t.enabled; $('mute').textContent = t.enabled ? 'Bisukan' : 'Bunyikan' }
  }
  return {
    stop:()=>end(false),
    dial(peer,video) {
      if (!active) prepare(show(peer,random(),video)).catch(failed)
    },
    async signal(peer,b) {
      if (b.type==='offer' && typeof b.sdp === 'string') {
        if (!active) show(peer,b.call,!!b.video,b.sdp)
        else if (active.id!==b.call) await send({peer,id:b.call},'hang')
      } else if (active && b.call===active.id && peer.id===active.peer.id) {
        if (b.type==='hang') end(false)
        if (b.type==='answer' && active.pc?.signalingState==='have-local-offer') {
          await active.pc.setRemoteDescription({type:'answer',sdp:b.sdp}).catch(failed)
        }
      }
    }
  }
}
