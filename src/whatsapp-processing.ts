// Ponto de entrada do Cloudflare Worker.
// Portas de entrada:
//   fetch     -> Landing Page (/), Login (/login), Painel (/inbox), Webhooks da Meta e APIs REST autenticadas
//   queue     -> Processa cada mensagem recebida (busca clínica, checa pausa da IA, chama Claude, responde no WhatsApp)
//   scheduled -> Cron diário (23:00 UTC / 20h Brasília) para confirmações de véspera multi-tenant
import { commercialAccess, canStillOperate, reserveUsage, finishUsage } from "./access";
import { reservePlanUsage, finishPlanUsage, effectivePlan, graceUntil } from './plans';
import { audioSeconds } from './audio-duration';
import { prepareVoice } from './voice';

import type { BotConfig, Env, InboundJob, ProfessionalRecord } from "./types";
import { arrayBufferToBase64 } from "./whatsapp";
import { whatsappTransport } from './channel-transport';
import { askClaude, type ImageAttachment } from "./claude";
import { buildSystemPromptParts } from "./prompt";
import { channelConfig } from './channel-config';

import { getInboundMessageByWaId, updateInboundMessageMediaAndBody, getTenantById, getTenantByPhoneNumberId, isConfiguredPhoneNumberId, loadHistory, markAnswered, saveOutbound, isAiPaused, createAppointment, getUpcomingAppointments, confirmUpcomingAppointmentForContact, listProfessionals, isCrucialConfigComplete } from "./db";

import { resolveTenantAccessToken } from "./auth";

import { mimeToExtension } from "./media";
import { claimChannelInbound, ensureConversation } from "./repositories/channel-conversations";

const { downloadMedia: downloadWhatsAppMedia, sendText, sendAudio } = whatsappTransport;
const MSG_MIDIA_NAO_SUPORTADA = "Por enquanto consigo atender por texto, áudio ou foto. Pode escrever ou enviar um áudio com sua dúvida? 😊";
const MSG_FALHA_IA = "Vou encaminhar sua mensagem para a nossa equipe, que responde assim que possível. Obrigada pela paciência!";

export async function processJob(job: InboundJob, env: Env): Promise<void> {
  const inbound = whatsappTransport.identify(job);
  const tenant = await getTenantByPhoneNumberId(env.DB, inbound.externalAccountId);
  if (!tenant || !tenant.active || !isConfiguredPhoneNumberId(tenant.phone_number_id)) {
    console.warn("número sem clínica ativa:", job.phoneNumberId);
    return;
  }

  const conversation = await ensureConversation(env.DB, tenant.id, inbound.channel,
    inbound.externalAccountId, inbound.externalContactId, job.contactName);
  const state = await claimChannelInbound(env.DB, conversation, inbound.externalMessageId,
    job.text, job.contactName);
  if (state === "done") return;
  if (!commercialAccess(tenant).can_operate) {
    await markAnswered(env.DB, job.waMessageId);
    return;
  }

  const token = await resolveTenantAccessToken(tenant, env);

  const isAudioJob = job.type === "audio" || job.type === "voice";
  const isImageJob = job.type === "image";

  let imageAttachment: ImageAttachment | null = null;
  let audioTranscriptReady = false;

  if ((isAudioJob || isImageJob) && job.mediaId) {
    const existing = state === "retry" ? await getInboundMessageByWaId(env.DB, job.waMessageId) : null;

    if (existing?.media_key || isAudioJob && existing?.body?.startsWith('[Áudio transcrito]:')) {
      // Retry: reaproveita mídia já salva no R2 e transcrição já gravada no D1
      if (isAudioJob) {
        audioTranscriptReady = Boolean(existing.body && existing.body.startsWith("[Áudio transcrito]:"));
      } else if (isImageJob && env.MEDIA_BUCKET && existing.media_key) {
        try {
          const obj = await env.MEDIA_BUCKET.get(existing.media_key);
          if (obj) {
            const bytes = await obj.arrayBuffer();
            imageAttachment = {
              mimeType: existing.media_mime || job.mimeType || "image/jpeg",
              base64Data: arrayBufferToBase64(bytes),
            };
          }
        } catch (err) {
          console.warn("Aviso ao reler imagem do R2 em retry:", String(err));
        }
      }
    } else if (token) {
      try {
        const maxBytes = isImageJob ? 5 * 1024 * 1024 : 10 * 1024 * 1024;
        const media = await downloadWhatsAppMedia(env, token, job.mediaId, maxBytes);
        const ext = mimeToExtension(media.mimeType);
        const yyyyMm = new Date().toISOString().slice(0, 7);
        const r2Key = `tenants/${tenant.id}/${yyyyMm}/${crypto.randomUUID()}.${ext}`;

        let savedMediaKey: string | null = null;
        if (env.MEDIA_BUCKET) {
          await env.MEDIA_BUCKET.put(r2Key, media.bytes, {
            httpMetadata: { contentType: media.mimeType },
          });
          savedMediaKey = r2Key;
        }

        if (isAudioJob) {
          let transcript = "";
          if (env.AI) {
            const duration = audioSeconds(media.bytes,media.mimeType);
            const quota = duration===null ? 'limit' : await reservePlanUsage(env,tenant,'transcription',job.waMessageId,duration);
            if (quota === 'pending') throw new Error('TRANSCRIPTION_PENDING');
            if (quota === 'reserved') {
            try {
              const aiRes = (await env.AI.run("@cf/openai/whisper-large-v3-turbo", {
                audio: arrayBufferToBase64(media.bytes),
                language: "pt",
                vad_filter: true,
              })) as { text?: string };
              transcript = aiRes?.text?.trim() || "";
              await finishPlanUsage(env,tenant.id,'transcription',job.waMessageId,!transcript);
            } catch (aiErr) {
              await finishPlanUsage(env,tenant.id,'transcription',job.waMessageId,true);
              console.warn(`[WHISPER_ERR] Falha ao transcrever áudio (tenant=${tenant.id}):`, String(aiErr));
            }
            }
          }
          audioTranscriptReady = Boolean(transcript);
          const storedBody = transcript ? `[Áudio transcrito]: ${transcript}` : "[Mensagem de áudio recebida]";
          await updateInboundMessageMediaAndBody(env.DB, job.waMessageId, storedBody, savedMediaKey, media.mimeType, "audio");
        } else if (isImageJob) {
          imageAttachment = {
            mimeType: media.mimeType,
            base64Data: arrayBufferToBase64(media.bytes),
          };
          const storedBody = job.text?.trim() ? job.text.trim() : "[Imagem enviada pelo paciente]";
          await updateInboundMessageMediaAndBody(env.DB, job.waMessageId, storedBody, savedMediaKey, media.mimeType, "image");
        }
      } catch (mediaErr) {
        console.warn(`[MEDIA_ERR] Erro ao processar mídia (${job.type}, tenant=${tenant.id}):`, String(mediaErr));
      }
    }
  }

  // VERIFICAÇÃO DE INTERVENÇÃO HUMANA:
  // Áudios já foram transcritos e fotos já foram salvas no R2 acima para que a recepcionista veja no painel.
  const paused = await isAiPaused(env.DB, tenant.id, job.from, job.phoneNumberId);
  if (paused) {
    console.log(`[HUMAN_TAKEOVER] IA pausada para o contato ${job.from} (tenant=${tenant.id}).`);
    await markAnswered(env.DB, job.waMessageId);
    return;
  }

  let parsedCfg: BotConfig | null = null;
  try {
    parsedCfg = JSON.parse(tenant.bot_config) as BotConfig;
  } catch {
    parsedCfg = null;
  }

  if (!isCrucialConfigComplete(parsedCfg)) {
    console.log(`[TRAINING_INCOMPLETE] Treinamento crucial incompleto para tenant ${tenant.id}. IA desligada até completar os dados.`);
    await markAnswered(env.DB, job.waMessageId);
    return;
  }

  if (!token) {
    throw new Error(`Token WhatsApp não configurado para a clínica ${tenant.id}`);
  }

  const trialRequest = tenant.commercial_status === 'trial';
  const planAtStart=JSON.stringify([effectivePlan(tenant),tenant.plan_offer_id,graceUntil(tenant)]);
  const planReservation = await reservePlanUsage(env,tenant,'responses',job.waMessageId);
  if (planReservation==='replay' || planReservation==='limit') {await markAnswered(env.DB,job.waMessageId);return;}
  if (planReservation!=='reserved') throw new Error('RESPONSE_PENDING');
  if (trialRequest) {
    const reservation = await reserveUsage(env, tenant.id, 'trial', job.waMessageId);
    if (reservation.kind === 'replay' || reservation.kind === 'limit') { await finishPlanUsage(env,tenant.id,'responses',job.waMessageId,true);await markAnswered(env.DB, job.waMessageId); return; }
    if (reservation.kind !== 'reserved') { await finishPlanUsage(env,tenant.id,'responses',job.waMessageId,true);throw new Error('RESPONSE_PENDING'); }
  }
  let sendAccepted=false;
  try {
  if (imageAttachment) {
    const imageQuota = await reservePlanUsage(env,tenant,'images',job.waMessageId);
    if(imageQuota==='pending')throw new Error('IMAGE_ANALYSIS_PENDING');
    if(imageQuota==='limit')imageAttachment=null;
  }
  let reply: string;
  let freshHistory: { role: "user" | "assistant"; content: string }[] = [];
  let activeProfessionals: ProfessionalRecord[] = [];
  const hasUsableContent =
    (job.type === "text" && Boolean(job.text?.trim())) ||
    (isAudioJob && audioTranscriptReady) ||
    (isImageJob && Boolean(imageAttachment));

  if (!hasUsableContent) {
    reply = MSG_MIDIA_NAO_SUPORTADA;
  } else {
    const cfg = parsedCfg as BotConfig;
    freshHistory = await loadHistory(env.DB, tenant.id, job.from, 20, job.phoneNumberId);

    // Obtém data/hora atual no fuso oficial de Brasília
    const nowBrasiliaStr = new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      dateStyle: "full",
      timeStyle: "short",
    }).format(new Date());

    // Obtém profissionais ativos e agendamentos futuros para a IA respeitar a grade por profissional
    const [upcoming, profs] = await Promise.all([
      getUpcomingAppointments(env.DB, tenant.id),
      listProfessionals(env.DB, tenant.id, true),
    ]);
    activeProfessionals = profs;

    const existingAppointments = upcoming.map((a) => ({
      scheduled_at: a.scheduled_at,
      duration: a.duration || "30 min",
      professional_id: a.professional_id ?? null,
      professional_name: a.professional_name ?? null,
    }));

    const systemParts = buildSystemPromptParts(cfg, {
      nowBrasiliaStr,
      existingAppointments,
      professionals: activeProfessionals,
    }, inbound.channel);

    reply = (await askClaude(env, systemParts, freshHistory, imageAttachment)) ?? MSG_FALHA_IA;
    if(imageAttachment) await finishPlanUsage(env,tenant.id,'images',job.waMessageId,reply===MSG_FALHA_IA);
  }

  const refreshedPlan=await getTenantById(env.DB,tenant.id);
  if(!refreshedPlan || JSON.stringify([effectivePlan(refreshedPlan),refreshedPlan.plan_offer_id,graceUntil(refreshedPlan)])!==planAtStart)throw new Error('PLAN_CHANGED');
  if (!await canStillOperate(env, tenant.id, trialRequest)) throw new Error('OPERATION_ENDED');
  // In request mode the reception confirms; no definite slot is created by AI.
  if (tenant.schedule_mode === 'request') {
    reply = reply.replace(/<<<AGENDAR:[\s\S]*?>>>/gi, '').replace(/<<<CONFIRMAR:[\s\S]*?>>>/gi, '').trim();
    reply += '\n\nSeu pedido depende da confirmação da recepção; nenhum horário está confirmado.';
  }
  // 1. Processa comando de agendamento automático feito pela IA durante a conversa
  const agendarRegex = /<<<AGENDAR:\s*({[\s\S]*?})\s*>>>/gi;
  const confirmarRegex = /<<<CONFIRMAR:\s*({[\s\S]*?})\s*>>>/gi;
  const matchAgendar = /<<<AGENDAR:\s*({[\s\S]*?})\s*>>>/i.exec(reply);

  if (matchAgendar) {
    let scheduledAt = "o horário escolhido";
    let procedure = "sua consulta";
    let bookingSucceeded = false;
    let conflictReason = "";

    try {
      const data = JSON.parse(matchAgendar[1]);
      const patientName = data.patient_name || job.contactName || "Paciente";
      procedure = data.procedure || "Consulta / Avaliação";
      scheduledAt = data.scheduled_at || "A combinar";
      const duration = data.duration || "30 min";
      const notes = data.notes || "Agendado via IA WhatsApp";

      let matchedProf: ProfessionalRecord | undefined;
      if (activeProfessionals.length > 0) {
        if (data.professional_id) {
          matchedProf = activeProfessionals.find((p) => p.id === Number(data.professional_id));
        }
        if (!matchedProf && data.professional_name) {
          const targetName = String(data.professional_name).toLowerCase().trim();
          matchedProf = activeProfessionals.find(
            (p) => p.name.toLowerCase().includes(targetName) || targetName.includes(p.name.toLowerCase())
          );
        }
        if (!matchedProf && activeProfessionals.length === 1) {
          matchedProf = activeProfessionals[0];
        }
      }

      const res = await createAppointment(
        env.DB,
        tenant.id,
        job.from,
        patientName,
        procedure,
        scheduledAt,
        "agendado",
        notes,
        duration,
        matchedProf?.id ?? null,
        matchedProf?.name ?? null,
        "IA",
        job.phoneNumberId
      );
      if (res.success) {
        bookingSucceeded = true;
        console.log('[AGENDAMENTO_IA] criado');
      } else {
        conflictReason = 'O horário ficou indisponível ou exige ajuste na agenda.';
        console.warn('[AGENDAMENTO_IA_CONFLITO] horário indisponível');
      }
    } catch {
      conflictReason = "Não foi possível validar os dados do horário solicitado.";
      console.warn('[AGENDAMENTO_IA] dados de agendamento inválidos');
    }

    reply = reply.replace(agendarRegex, "").trim();

    // Se houve conflito ou erro ao gravar na agenda, NUNCA envia falso positivo ("Agendei!").
    // Recalcula a grade atualizada e pede à IA uma resposta natural oferecendo alternativas livres.
    if (!bookingSucceeded) {
      const fallbackConflictMsg = `Desculpe! O horário de ${scheduledAt} para ${procedure} acabou de ser preenchido na nossa agenda. 😕\n\nQual outro dia ou horário ficaria melhor para você?`;
      let correctedReply: string | null = null;

      if (hasUsableContent && parsedCfg && freshHistory.length > 0) {
        try {
          const latestUpcoming = await getUpcomingAppointments(env.DB, tenant.id);
          const nowBrasiliaStr = new Intl.DateTimeFormat("pt-BR", {
            timeZone: "America/Sao_Paulo",
            dateStyle: "full",
            timeStyle: "short",
          }).format(new Date());

          const retryParts = buildSystemPromptParts(parsedCfg, {
            nowBrasiliaStr,
            existingAppointments: latestUpcoming.map((a) => ({
              scheduled_at: a.scheduled_at,
              duration: a.duration || "30 min",
              professional_id: a.professional_id ?? null,
              professional_name: a.professional_name ?? null,
            })),
            professionals: activeProfessionals,
          }, inbound.channel);
          retryParts.dynamicContext +=
            `\n\nATENÇÃO CRÍTICA DO SISTEMA:\n` +
            `- A tentativa de registrar o agendamento em "${scheduledAt}" (${procedure}) FALHOU por conflito na grade (${conflictReason}).\n` +
            `- NÃO diga que o horário foi agendado ou reservado.\n` +
            `- NÃO inclua a tag <<<AGENDAR>>> nem <<<CONFIRMAR>>> nesta resposta.\n` +
            `- Peça desculpas com naturalidade, avise que esse horário acabou de ser preenchido e sugira opções livres respeitando a grade atualizada acima.`;

          correctedReply = await askClaude(env, retryParts, freshHistory);
          if (correctedReply) {
            correctedReply = correctedReply
              .replace(agendarRegex, "")
              .replace(confirmarRegex, "")
              .trim();
          }
        } catch (retryErr) {
          console.warn("Aviso: falha ao regenerar resposta de conflito via Claude, usando fallback padrão:", String(retryErr));
        }
      }

      reply = correctedReply || fallbackConflictMsg;
    }
  }

  // 2. Processa confirmação de consulta pelo paciente via IA
  const matchConfirmar = /<<<CONFIRMAR:\s*({[\s\S]*?})\s*>>>/i.exec(reply);
  if (matchConfirmar) {
    try {
      const confirmed = await confirmUpcomingAppointmentForContact(env.DB, tenant.id, job.from, job.phoneNumberId);
      if (confirmed) {
        console.log('[CONFIRMACAO_IA] confirmada');
      } else {
        console.warn('[CONFIRMACAO_IA] sem agendamento pendente');
      }
    } catch (e) {
      console.error("Erro ao processar tag <<<CONFIRMAR>>>:", e);
    }
    reply = reply.replace(confirmarRegex, "").trim();
  }

  reply = reply.slice(0, 4000);

  if (!await canStillOperate(env, tenant.id, trialRequest)) throw new Error('OPERATION_ENDED');
  let voice:Awaited<ReturnType<typeof prepareVoice>>=null;
  if (isAudioJob && audioTranscriptReady && parsedCfg && channelConfig(parsedCfg, 'whatsapp').voice_replies===true) {
    try {voice=await prepareVoice(env,tenant,job.waMessageId,reply);}catch {console.warn('[VOICE_UNAVAILABLE]',JSON.stringify({tenantId:tenant.id}));}
  }
  if(voice){
    const latest=await getTenantById(env.DB,tenant.id);
    if(!latest || JSON.stringify([effectivePlan(latest),latest.plan_offer_id,graceUntil(latest)])!==planAtStart)throw new Error('PLAN_CHANGED');
    if (!await canStillOperate(env,tenant.id,trialRequest)) throw new Error('OPERATION_ENDED');
  }
  const sentId = voice ? await sendAudio(env,tenant.phone_number_id,token,job.from,voice.bytes)
    : await sendText(env, tenant.phone_number_id, token, job.from, reply);
  if (!sentId) throw new Error('WHATSAPP_SEND_NOT_CONFIRMED');
  sendAccepted=true;
  // Persist the accepted send before other local writes, so a retry cannot resend it.
  if (trialRequest) await finishUsage(env, tenant.id, 'trial', job.waMessageId, { sentId });
  await finishPlanUsage(env,tenant.id,'responses',job.waMessageId);
  if(voice)await finishPlanUsage(env,tenant.id,'voice',job.waMessageId);
  await saveOutbound(env.DB, tenant.id, job.from, reply, sentId, job.phoneNumberId);
  if(voice)await updateInboundMessageMediaAndBody(env.DB,sentId,reply,voice.key,voice.mime,'audio');
  await markAnswered(env.DB, job.waMessageId);
  } catch (error) {
    if(sendAccepted)throw error;
    await finishPlanUsage(env,tenant.id,'responses',job.waMessageId,true);
    await finishPlanUsage(env,tenant.id,'images',job.waMessageId,true);
    await finishPlanUsage(env,tenant.id,'voice',job.waMessageId,true);
    if (trialRequest) await finishUsage(env, tenant.id, 'trial', job.waMessageId, null, true);
    throw error;
  }
}

