"use server";
import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActiveMembership } from "@/lib/auth-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { assertAgentAccess } from "@/lib/commandcenter-agent-store";
import { TECHNICAL_AGENT_ID } from "@/lib/commandcenter-agent-contract";
import { canReadMcpCommandCenter } from "@/lib/commandcenter-mcp-store";
import {configuredAgent, workflowInput, sqlWorkflowFeedback} from '@/lib/agent-workflows';
import { createAgentJobForm } from "@/lib/commandcenter-agent-job-form";

export async function createAgentJob(form:FormData) {
  const parsed=createAgentJobForm.safeParse(Object.fromEntries(form));
  if(!parsed.success)redirect("/app/ai-hub/agents?fout=velden");
  const {user,membership}=await requireActiveMembership();
  let failed=false;
  let createdId:string|undefined;
  let reused=false;
  try {
    await assertAgentAccess({userId:user.id,organizationId:membership.organization_id,grantId:parsed.data.grant_id});
    const expanded=process.env.BESC_AGENT_WORKFLOWS_ENABLED==='true';
    const extras=expanded?workflowInput.parse({agent_key:form.get('agent_key'),context_sections:form.getAll('context_sections'),context_excerpt:form.get('context_excerpt')??'',context_reference:form.get('context_reference')??'',context_confirmed:form.get('context_confirmed')==='on'}):null;
    const chosen=extras?configuredAgent(extras.agent_key,process.env):null;
    if(expanded&&!chosen)throw Error('agent_channel_invalid');
    const {data,error}=await createAdminClient().rpc(expanded?'create_agent_workflow_job':"create_commandcenter_agent_job",{
      p_actor:user.id,p_org:membership.organization_id,p_grant:parsed.data.grant_id,p_agent:chosen?.agentId??TECHNICAL_AGENT_ID,
      p_key:parsed.data.idempotency_key,p_request:parsed.data.request,p_entity:parsed.data.source_entity,
      p_source:parsed.data.source_id,p_version:parsed.data.source_version,
      ...(extras?{p_agent_key:extras.agent_key,p_sections:extras.context_sections,p_excerpt:extras.context_excerpt,p_reference:extras.context_reference,p_confirmed:extras.context_confirmed}:{}),
    });
    failed=Boolean(error);
    createdId=data?.id;reused=data?.reused===true;
  }catch{failed=true;}
  if(failed)redirect("/app/ai-hub/agents?fout=opslaan");
  revalidatePath("/app/ai-hub/agents");redirect("/app/ai-hub/agents?succes="+(reused?'hergebruikt':'opdracht')+(createdId?'&job='+createdId:''));
}
export async function reviewAgentResult(form:FormData) {
  const input=z.object({job_id:z.string().uuid(),review:z.enum(["accepted","rejected"])}).safeParse(Object.fromEntries(form));
  if(!input.success)redirect("/app/ai-hub/agents?fout=velden");
  const {supabase,user,membership}=await requireActiveMembership();
  if(process.env.BESC_AGENT_WORKFLOWS_ENABLED==='true'){
    const {data:caps,error}=await supabase.rpc('f1_capabilities',{p_organization_id:membership.organization_id});
    if(error||!caps?.chair)redirect('/app/ai-hub/agents?fout=rechten');
  }
  if(process.env.COMMANDCENTER_AGENT_RESULTS_ENABLED!=="true" || !await canReadMcpCommandCenter(user.id,membership.organization_id))redirect("/app/ai-hub/agents?fout=rechten");
  const expanded=process.env.BESC_AGENT_WORKFLOWS_ENABLED==='true';
  const {error}=expanded?await supabase.rpc('review_agent_workflow_result',{p_org:membership.organization_id,p_job:input.data.job_id,p_review:input.data.review}):await createAdminClient().rpc("review_commandcenter_agent_result",{p_actor:user.id,p_org:membership.organization_id,p_job:input.data.job_id,p_review:input.data.review});
  if(error)redirect("/app/ai-hub/agents?fout=review");
  revalidatePath("/app/ai-hub/agents");redirect("/app/ai-hub/agents?succes=review&job="+input.data.job_id);
}
export async function manageAgentWorkflow(form:FormData){
  if(process.env.BESC_AGENT_WORKFLOWS_ENABLED!=='true')redirect('/app/ai-hub/agents?fout=uit');
  const {supabase,user,membership}=await requireActiveMembership();
  const org=membership.organization_id,op=String(form.get('operation')??'');
  const id=z.string().uuid().safeParse(form.get('job_id'));
  let error:{message?:string}|null=null;
  if(op==='pause'||op==='resume'){
    if(op==='resume'&&form.get('confirmed')!=='on')redirect('/app/ai-hub/agents?fout=velden');
    ({error}=await supabase.rpc('set_agent_workflow_pause',{p_org:org,p_paused:op==='pause'}));
  }else if(!id.success){redirect('/app/ai-hub/agents?fout=velden');}
  else if(op==='cancel'){
    if(!await canReadMcpCommandCenter(user.id,org))redirect('/app/ai-hub/agents?fout=rechten');
    ({error}=await createAdminClient().rpc('cancel_agent_workflow_job',{p_actor:user.id,p_org:org,p_job:id.data}));
  }else redirect('/app/ai-hub/agents?fout=velden');
  revalidatePath('/app/ai-hub/agents');
  redirect('/app/ai-hub/agents?'+(error?'melding='+encodeURIComponent(sqlWorkflowFeedback(error)):'succes=beheer')+(id.success?'&job='+id.data:''));
}
