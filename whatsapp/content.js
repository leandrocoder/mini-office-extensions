// What a WhatsApp message says, in one line of text: { type, text }, or null for the ones that are
// not something a person said (keys, reactions, votes, settings...).
const MEDIA = { imageMessage: 'image', videoMessage: 'video', ptvMessage: 'video', audioMessage: 'audio', documentMessage: 'document', stickerMessage: 'sticker' };

function describe(content, normalize) {
  const m = normalize(content);
  if (!m) return null;
  if (typeof m.conversation === 'string' && m.conversation) return { type: 'text', text: m.conversation };
  if (m.extendedTextMessage) return { type: 'text', text: m.extendedTextMessage.text || '' };
  for (const [key, type] of Object.entries(MEDIA)) {
    if (!m[key]) continue;
    const name = type === 'document' ? m[key].fileName || '' : '';
    return { type, text: [name, m[key].caption].filter(Boolean).join('\n') };
  }
  const place = m.locationMessage || m.liveLocationMessage;
  if (place) return { type: 'location', text: [place.name, place.address, `${place.degreesLatitude}, ${place.degreesLongitude}`].filter(Boolean).join('\n') };
  if (m.contactMessage) return { type: 'contact', text: m.contactMessage.displayName || '' };
  if (m.contactsArrayMessage) return { type: 'contact', text: (m.contactsArrayMessage.contacts || []).map((c) => c.displayName).join(', ') };
  const poll = m.pollCreationMessage || m.pollCreationMessageV2 || m.pollCreationMessageV3;
  if (poll) return { type: 'poll', text: [poll.name, ...(poll.options || []).map((o) => `- ${o.optionName}`)].join('\n') };
  if (m.eventMessage) return { type: 'event', text: [m.eventMessage.name, m.eventMessage.description].filter(Boolean).join('\n') };
  const reply = m.buttonsResponseMessage?.selectedDisplayText || m.templateButtonReplyMessage?.selectedDisplayText || m.listResponseMessage?.title;
  if (reply) return { type: 'text', text: reply };
  return null;
}

module.exports = { describe, MEDIA };
