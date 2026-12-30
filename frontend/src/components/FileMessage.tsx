import { useEffect, useState } from 'react'
import { loadAttachment } from '../services/chat'
import { safeType, type AttachmentKey } from '../services/attachment'
export default function FileMessage({chatId,messageId,attachment}:{chatId:string;messageId:string;attachment:AttachmentKey}) {
 const [url,setUrl]=useState(''); const [error,setError]=useState('')
 useEffect(()=>{let active=true;let objectUrl='';loadAttachment(chatId,messageId,attachment).then(blob=>{if(!active)return;objectUrl=URL.createObjectURL(blob);setUrl(objectUrl)}).catch(()=>{if(active)setError('Unable to decrypt or load this attachment.')});return()=>{active=false;if(objectUrl)URL.revokeObjectURL(objectUrl)}},[chatId,messageId,attachment.key,attachment.iv])
 if(error)return <p>{error}</p>
 if(!url)return <p>Decrypting attachment…</p>
 const type=safeType(attachment.type)
 return <div className="file-attachment">
 {type.startsWith('image/') ? <a href={url} download={attachment.name}><img className="message-image" src={url} alt={attachment.name}/></a>
 : type.startsWith('video/') ? <video className="attachment-video" src={url} controls preload="metadata"/>
 : type.startsWith('audio/') ? <audio src={url} controls/>
 : type==='application/pdf' ? <iframe className="attachment-pdf" src={url} title={attachment.name} sandbox=""/>
 : <a href={url} download={attachment.name}>Download {attachment.name}</a>}
 <div className="attachment-caption"><strong>{attachment.name}</strong><span>{(attachment.size/1024/1024).toFixed(2)} MB</span><a href={url} download={attachment.name}>Download</a></div>
 </div>
}
