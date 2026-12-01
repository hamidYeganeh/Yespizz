import { cookies } from "next/headers";
import { respond,jsonBody,inputText } from "./commerce-http";
import { activateShift,endShift,handoff,jobs,session,updateCourierLocation } from "./couriers";
export function GET(){return respond(async()=>{
  const {owner,courier}=session((await cookies()).get("courier-shift")?.value || "");
  return jobs(owner,courier);
});}
export function POST(request:Request){return respond(async()=>{
  const body=await jsonBody(request), jar=await cookies();
  const cookieOptions = { httpOnly: true, sameSite: "strict" as const, secure: process.env.NODE_ENV === "production", path: "/api/courier" };
  if(body.action==="login"){
    jar.set("courier-shift",activateShift(inputText(body.code,32,true)),{...cookieOptions,maxAge:43200});
  }else{
    const token=jar.get("courier-shift")?.value || "";
    if (body.action === "logout") {
      if (token) endShift(token);
      jar.set("courier-shift", "", { ...cookieOptions, maxAge: 0 });
      return { ok: true };
    }
    const {owner,courier}=session(token);
    if(body.action==="location") await updateCourierLocation(token,inputText(body.reference,100,true),body.lat,body.lng);
    else if(body.action==="pickup" || body.action==="deliver") await handoff(owner,courier,inputText(body.reference,100,true),body.action==="deliver");
    else throw Error("Unknown action");
  }
  return {ok:true};
});}
