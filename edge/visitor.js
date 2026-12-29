// Someone with IPv6 owns a whole /64 network, so its addresses count as one visitor.
export function visitor(address){
  if(!address?.includes(':')||address.includes('.'))return address||'unknown'
  const [head,tail='']=address.split('::'),groups=head.split(':').filter(Boolean),rest=tail.split(':').filter(Boolean)
  if(address.includes('::'))while(groups.length+rest.length<8)groups.push('0')
  return [...groups,...rest].slice(0,4).map(group=>parseInt(group,16).toString(16)).join(':')+'::/64'
}
