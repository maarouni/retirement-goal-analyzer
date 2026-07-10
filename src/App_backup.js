import React, { useState, useMemo } from "react";

// ─── Access Control ───────────────────────────────────────────────────────────
import { APP_PASSWORD, USER_PINS } from "./secrets";
const PIN_TO_NAME = Object.fromEntries(Object.entries(USER_PINS).map(([n,p])=>[p,n]));

// ─── Colors (identical to LIFRA / Estate Liquidity Analyzer) ─────────────────
const C = {
  bg: "#0a1628",
  panel: "#0f2040",
  card: "#1a3a5c",
  cardLt: "#1e4570",
  blue: "#4472C4",
  blueLt: "#6b9de8",
  gold: "#C9A84C",
  goldLt: "#F0D98C",
  white: "#F5F7FA",
  muted: "#8A9BB5",
  green: "#7CFC00",
  greenDk: "#2ECC8A",
  teal: "#3DDC97",
  tealLt: "#9FEFD0",
  red: "#FF6B6B",
  orange: "#FFD700",
  border: "rgba(68,114,196,0.35)",
  grid: "rgba(138,155,181,0.12)",
};

// ─── Retirement Goal Core Math ────────────────────────────────────────────────
// Growing annuity DUE — future value (contributions/withdrawals at start of period, growing at `g`)
function growingAnnuityDueFV(pmt, r, g, n) {
  if (n <= 0) return 0;
  if (Math.abs(r - g) < 1e-9) g = r + 1e-6;
  return pmt * ((Math.pow(1 + r, n) - Math.pow(1 + g, n)) / (r - g)) * (1 + r);
}
// Growing annuity DUE — present value
function growingAnnuityDuePV(pmt, r, g, n) {
  if (n <= 0) return 0;
  if (Math.abs(r - g) < 1e-9) g = r + 1e-6;
  return pmt * ((1 - Math.pow((1 + g) / (1 + r), n)) / (r - g)) * (1 + r);
}

function retirementMath(inputs) {
  const {
    currentBalance, annualSavings, currentIncome, desiredIncome,
    yearsToRetirement, yearsOfRetirementIncome,
    preReturn, postReturn, inflation,
  } = inputs;

  // Projected balance at start of retirement (current trajectory)
  const fvBalance = currentBalance * Math.pow(1 + preReturn, yearsToRetirement);
  const fvSavings = growingAnnuityDueFV(annualSavings, preReturn, inflation, yearsToRetirement);
  const projectedBalance = fvBalance + fvSavings;

  // Inflation-adjusted income goal at start of retirement
  const incomeGoalFuture = desiredIncome * Math.pow(1 + inflation, yearsToRetirement);

  // Balance needed at retirement to fund incomeGoalFuture, growing w/ inflation, for N yrs
  const balanceNeeded = growingAnnuityDuePV(incomeGoalFuture, postReturn, inflation, yearsOfRetirementIncome);

  // What the projected balance can actually sustain (first-year withdrawal)
  const pvFactor = growingAnnuityDuePV(1, postReturn, inflation, yearsOfRetirementIncome);
  const projectedRetirementIncome = pvFactor > 0 ? projectedBalance / pvFactor : 0;

  const balanceShortfall = Math.max(balanceNeeded - projectedBalance, 0);
  const incomeShortfall = Math.max(incomeGoalFuture - projectedRetirementIncome, 0);
  const goalMet = balanceShortfall <= 0.5;

  // Additional annual savings required to close the gap (if any)
  const savingsFVFactor = growingAnnuityDueFV(1, preReturn, inflation, yearsToRetirement);
  const additionalSavingsNeeded = (!goalMet && savingsFVFactor > 0) ? balanceShortfall / savingsFVFactor : 0;
  const requiredSavings = annualSavings + additionalSavingsNeeded;

  return {
    projectedBalance, incomeGoalFuture, balanceNeeded,
    projectedRetirementIncome, balanceShortfall, incomeShortfall, goalMet,
    requiredSavings, additionalSavingsNeeded,
  };
}

// Year-by-year trajectory for both the Goal path and the Current (actual) path
function buildTrajectory(inputs, results) {
  const {
    currentBalance, annualSavings, yearsToRetirement, yearsOfRetirementIncome,
    preReturn, postReturn, inflation,
  } = inputs;
  const { balanceNeeded, incomeGoalFuture, projectedBalance, projectedRetirementIncome } = results;

  const totalYears = yearsToRetirement + yearsOfRetirementIncome;
  const pts = [];

  let curBal = currentBalance;
  let goalBal = balanceNeeded / Math.pow(1 + preReturn, yearsToRetirement); // starting goal PV
  let curWithdrawal = incomeGoalFuture; // placeholder, recomputed below for decumulation
  let actualWithdrawal = projectedRetirementIncome;

  for (let y = 0; y <= totalYears; y++) {
    if (y <= yearsToRetirement) {
      // Accumulation: goal path grows smoothly to balanceNeeded exactly at yearsToRetirement
      const goalPath = balanceNeeded / Math.pow(1 + preReturn, yearsToRetirement - y);
      const curPath = currentBalance * Math.pow(1 + preReturn, y)
        + growingAnnuityDueFV(annualSavings, preReturn, inflation, y);
      pts.push({ year: y, goal: goalPath, current: curPath });
      if (y === yearsToRetirement) { goalBal = goalPath; curBal = curPath; }
    } else {
      const k = y - yearsToRetirement; // 1..N
      const goalPmt = incomeGoalFuture * Math.pow(1 + inflation, k - 1);
      const curPmt = projectedRetirementIncome * Math.pow(1 + inflation, k - 1);
      goalBal = Math.max(goalBal * (1 + postReturn) - goalPmt, 0);
      curBal = Math.max(curBal * (1 + postReturn) - curPmt, 0);
      pts.push({ year: y, goal: goalBal, current: curBal });
    }
  }
  return pts;
}

// ─── Gate Screen ──────────────────────────────────────────────────────────────
function GateScreen({ onAuth }) {
  const [step, setStep] = useState("password");
  const [pwd, setPwd] = useState("");
  const [pin, setPin] = useState("");
  const [pwdErr, setPwdErr] = useState("");
  const [pinErr, setPinErr] = useState("");

  const iStyle = { width:"100%", boxSizing:"border-box", background:C.card,
    border:`1px solid ${C.border}`, borderRadius:8, padding:"12px 14px",
    color:C.white, fontSize:15, marginBottom:10, outline:"none" };
  const bStyle = { width:"100%", padding:"13px", background:C.blue, border:"none",
    color:C.white, borderRadius:8, cursor:"pointer", fontSize:15, fontWeight:700,
    marginTop:4, boxSizing:"border-box" };

  return (
    <div style={{minHeight:"100vh",background:C.bg,display:"flex",alignItems:"center",justifyContent:"center"}}>
      <div style={{width:380,background:C.panel,borderRadius:16,padding:"36px 32px",
        border:`1px solid ${C.border}`,boxShadow:"0 24px 64px rgba(0,0,0,0.6)"}}>
        <div style={{textAlign:"center",marginBottom:28}}>
          <div style={{fontSize:11,color:C.blue,letterSpacing:3,textTransform:"uppercase",marginBottom:6}}>
            RealEstate-Analytics.ai
          </div>
          <div style={{fontSize:22,fontWeight:700,fontFamily:"Georgia,serif",color:C.white}}>
            🏝️ Retirement Goal Analyzer
          </div>
          <div style={{fontSize:12,color:C.muted,marginTop:6}}>Interactive Retirement Needs &amp; Assumptions Modeling</div>
          <div style={{fontSize:11,color:C.muted,marginTop:4}}>
            {step==="password"?"🔒 Enter access password":"🔑 Enter your PIN"}
          </div>
        </div>
        {step==="password" && (
          <form onSubmit={e=>{e.preventDefault();
            if(pwd===APP_PASSWORD){setStep("pin");setPwdErr("");}
            else setPwdErr("❌ Incorrect password.");}}>
            <input type="password" placeholder="Access password" value={pwd} autoComplete="current-password" name="password"
              onChange={e=>setPwd(e.target.value)} style={iStyle}/>
            {pwdErr && <div style={{color:C.red,fontSize:12,marginBottom:8}}>{pwdErr}</div>}
            <button type="submit" style={bStyle}>Continue →</button>
          </form>
        )}
        {step==="pin" && (
          <form onSubmit={e=>{e.preventDefault();
            const name=PIN_TO_NAME[pin.trim()];
            if(name) onAuth(name); else setPinErr("❌ Incorrect PIN.");}}>
            <input type="password" placeholder="Your PIN" value={pin} autoComplete="one-time-code" name="pin"
              onChange={e=>setPin(e.target.value)} maxLength={4} inputMode="numeric" style={iStyle}/>
            {pinErr && <div style={{color:C.red,fontSize:12,marginBottom:8}}>{pinErr}</div>}
            <button type="submit" style={bStyle}>Access Analyzer →</button>
            <button type="button" onClick={()=>{setStep("password");setPwd("");setPin("");setPinErr("");}}
              style={{...bStyle,background:"transparent",color:C.muted,border:`1px solid ${C.border}`,marginTop:8}}>
              ← Back</button>
          </form>
        )}
        <div style={{textAlign:"center",marginTop:20,fontSize:10,color:C.muted}}>
          Protected — NYL APG Advanced Planning | RealEstate-Analytics.ai
        </div>
      </div>
    </div>
  );
}

// ─── UI Helpers (identical to LIFRA / Estate Liquidity Analyzer) ────────────
const Label = ({children, sub}) => (
  <div style={{marginBottom:3}}>
    <span style={{fontSize:11,color:C.muted}}>{children}</span>
    {sub && <span style={{fontSize:10,color:C.blue,marginLeft:6}}>{sub}</span>}
  </div>
);

function NumInput({label, value, onChange, min=0, max=999999999, step=1000, sub, prefix="$"}) {
  const [editing, setEditing] = useState(false);
  const [raw, setRaw] = useState("");
  return (
    <div style={{marginBottom:12}}>
      <Label sub={sub}>{label}</Label>
      {editing ? (
        <input type="text" autoFocus value={raw}
          onChange={e=>setRaw(e.target.value)}
          onBlur={()=>{const v=parseFloat(raw.replace(/[$,%,\s]/g,""));
            if(!isNaN(v)) onChange(Math.min(max,Math.max(min,v)));
            setEditing(false);}}
          onKeyDown={e=>{if(e.key==="Enter"){const v=parseFloat(raw.replace(/[$,%,\s]/g,""));
            if(!isNaN(v)) onChange(Math.min(max,Math.max(min,v)));setEditing(false);}
            if(e.key==="Escape")setEditing(false);}}
          style={{width:"100%",boxSizing:"border-box",background:C.card,
            border:`1px solid ${C.gold}`,borderRadius:6,padding:"7px 10px",
            color:C.white,fontSize:13,outline:"none"}}/>
      ) : (
        <div onClick={()=>{setEditing(true);setRaw(String(value));}}
          title="Click to edit"
          style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:6,
            padding:"7px 10px",fontSize:13,color:C.white,cursor:"text",
            display:"flex",justifyContent:"space-between"}}>
          <span style={{color:C.muted,fontSize:11}}>{prefix}</span>
          <span>{prefix==="$"?value.toLocaleString():value}</span>
        </div>
      )}
    </div>
  );
}

function SliderRow({label, value, min, max, step=0.001, display, onChange, sub}) {
  return (
    <div style={{marginBottom:12}}>
      <div style={{display:"flex",justifyContent:"space-between",marginBottom:3}}>
        <Label sub={sub}>{label}</Label>
        <span style={{fontSize:12,fontWeight:700,color:C.goldLt}}>{display(value)}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={e=>onChange(parseFloat(e.target.value))}
        style={{width:"100%",accentColor:C.blue}}/>
    </div>
  );
}

function TextInput({label, value, onChange, placeholder}) {
  return (
    <div style={{marginBottom:12}}>
      <Label>{label}</Label>
      <input type="text" value={value} onChange={e=>onChange(e.target.value)}
        placeholder={placeholder}
        style={{width:"100%",boxSizing:"border-box",background:C.card,
          border:`1px solid ${C.border}`,borderRadius:6,padding:"7px 10px",
          color:C.white,fontSize:13,outline:"none"}}/>
    </div>
  );
}

function SelectInput({label, value, options, onChange}) {
  return (
    <div style={{marginBottom:12}}>
      <Label>{label}</Label>
      <select value={value} onChange={e=>onChange(e.target.value)}
        style={{width:"100%",background:C.card,border:`1px solid ${C.border}`,
          borderRadius:6,padding:"7px 10px",color:C.white,fontSize:13}}>
        {options.map(o=><option key={o}>{o}</option>)}
      </select>
    </div>
  );
}

function Toggle({label, checked, onChange, help}) {
  return (
    <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:10,
      background:C.card,borderRadius:8,padding:"10px 12px",border:`1px solid ${C.border}`}}>
      <input type="checkbox" checked={checked} onChange={e=>onChange(e.target.checked)}
        style={{accentColor:C.blue,width:16,height:16,cursor:"pointer"}}/>
      <div>
        <div style={{fontSize:12,color:C.white,fontWeight:600}}>{label}</div>
        {help && <div style={{fontSize:10,color:C.muted,marginTop:2}}>{help}</div>}
      </div>
    </div>
  );
}

function MetricCard({label, value, color=C.white, sub}) {
  return (
    <div style={{background:C.card,borderRadius:10,padding:"14px 16px",
      border:`1px solid ${C.border}`,flex:"1 1 150px",textAlign:"center"}}>
      <div style={{fontSize:10,color:C.muted,textTransform:"uppercase",letterSpacing:1,marginBottom:6}}>{label}</div>
      <div style={{fontSize:22,fontWeight:700,color,fontFamily:"Georgia,serif"}}>{value}</div>
      {sub && <div style={{fontSize:10,color:C.muted,marginTop:4}}>{sub}</div>}
    </div>
  );
}

function SectionHeader({children, caption}) {
  return (
    <div style={{borderLeft:`4px solid ${C.blue}`,paddingLeft:12,marginBottom:16,marginTop:24}}>
      <div style={{fontSize:16,fontWeight:700,color:C.white,fontFamily:"Georgia,serif"}}>{children}</div>
      {caption && <div style={{fontSize:11,color:C.muted,marginTop:3}}>{caption}</div>}
    </div>
  );
}

// ─── Goal Trajectory Area Chart (SVG) ─────────────────────────────────────────
function TrajectoryChart({ data, retireYearIdx, curAge, retireAge, endAge }) {
  const W=700, H=280, PL=70, PR=20, PT=30, PB=40;
  const cW=W-PL-PR, cH=H-PT-PB;
  const maxV = Math.max(...data.map(d=>Math.max(d.goal,d.current)), 1);
  const n = data.length - 1;
  const xPx = i => PL + (i/n)*cW;
  const yPx = v => PT + cH - (v/maxV)*cH;
  const fmt = v => v>=1000000?`$${(v/1000000).toFixed(1)}M`:v>=1000?`$${Math.round(v/1000)}K`:`$${Math.round(v)}`;
  const ticks = 4;

  const areaPath = (key) => {
    const top = data.map((d,i)=>`${xPx(i)},${yPx(d[key])}`).join(" L ");
    return `M ${xPx(0)},${yPx(0)} L ${top} L ${xPx(n)},${yPx(0)} Z`;
  };

  const milestones = [
    { idx: 0, label: "1", age: curAge },
    { idx: retireYearIdx, label: "2", age: retireAge },
    { idx: n, label: "3", age: endAge },
  ];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{width:"100%",height:"auto"}}>
      {/* legend */}
      <g transform={`translate(${PL},8)`}>
        <rect x="0" y="0" width="14" height="10" fill={C.tealLt} opacity="0.5"/>
        <text x="18" y="9" style={{fontSize:9,fill:C.muted}}>Retirement Goal</text>
        <rect x="140" y="0" width="14" height="10" fill={C.teal} opacity="0.85"/>
        <text x="158" y="9" style={{fontSize:9,fill:C.muted}}>Current Trajectory</text>
      </g>

      {Array.from({length:ticks+1},(_,i)=>(
        <line key={i} x1={PL} y1={PT+(i/ticks)*cH} x2={W-PR} y2={PT+(i/ticks)*cH}
          stroke={C.grid} strokeWidth="1" strokeDasharray="3,3"/>
      ))}
      {Array.from({length:ticks+1},(_,i)=>{
        const v=((ticks-i)/ticks)*maxV;
        return <text key={i} x={PL-6} y={PT+(i/ticks)*cH+4} textAnchor="end"
          style={{fontSize:9,fill:C.muted}}>{fmt(v)}</text>;
      })}

      <path d={areaPath("goal")} fill={C.tealLt} opacity="0.35"/>
      <path d={areaPath("current")} fill={C.teal} opacity="0.55"/>
      <polyline points={data.map((d,i)=>`${xPx(i)},${yPx(d.current)}`).join(" ")}
        fill="none" stroke={C.teal} strokeWidth="2"/>
      <polyline points={data.map((d,i)=>`${xPx(i)},${yPx(d.goal)}`).join(" ")}
        fill="none" stroke={C.tealLt} strokeWidth="1.5" strokeDasharray="4,3"/>

      {milestones.map(m=>(
        <g key={m.label}>
          <circle cx={xPx(m.idx)} cy={yPx(data[m.idx].current)} r="7" fill={C.bg} stroke={C.blueLt} strokeWidth="2"/>
          <text x={xPx(m.idx)} y={yPx(data[m.idx].current)+3} textAnchor="middle"
            style={{fontSize:8,fill:C.blueLt,fontWeight:"bold"}}>{m.label}</text>
        </g>
      ))}

      <line x1={PL} y1={PT} x2={PL} y2={PT+cH} stroke={C.muted} strokeWidth="1"/>
      <line x1={PL} y1={PT+cH} x2={W-PR} y2={PT+cH} stroke={C.muted} strokeWidth="1"/>
    </svg>
  );
}

// ─── Main App ─────────────────────────────────────────────────────────────────
function RetirementApp({ userName }) {

  // ── Agent fields
  const [agentName, setAgentName] = useState("");
  const [agentCode, setAgentCode] = useState("");
  const [goName, setGoName] = useState("");

  // ── Client fields
  const [clientFirst, setClientFirst] = useState("");
  const [clientLast, setClientLast] = useState("");
  const [currentAge, setCurrentAge] = useState(36);

  // ── Income Goal fields
  const [currentIncome, setCurrentIncome] = useState(100000);
  const [desiredMode, setDesiredMode] = useState("percent"); // "percent" | "dollar"
  const [replacementPct, setReplacementPct] = useState(1.5);
  const [desiredIncomeDollar, setDesiredIncomeDollar] = useState(150000);
  const [targetRetirementAge, setTargetRetirementAge] = useState(67);
  const [yearsOfRetirementIncome, setYearsOfRetirementIncome] = useState(20);

  // ── Assets & Savings
  const [currentBalance, setCurrentBalance] = useState(500000);
  const [annualSavings, setAnnualSavings] = useState(12000);

  // ── Rate assumptions
  const [preReturn, setPreReturn] = useState(0.08);
  const [postReturn, setPostReturn] = useState(0.04);
  const [inflation, setInflation] = useState(0.02);

  // ── Email
  const [apgEmail, setApgEmail] = useState("apg@newyorklife.com");

  const [activeStep, setActiveStep] = useState(1);

  const desiredIncome = desiredMode === "percent" ? currentIncome * replacementPct : desiredIncomeDollar;
  const yearsToRetirement = Math.max(targetRetirementAge - currentAge, 1);

  const inputs = {
    currentBalance, annualSavings, currentIncome, desiredIncome,
    yearsToRetirement, yearsOfRetirementIncome, preReturn, postReturn, inflation,
  };

  const results = useMemo(() => retirementMath(inputs),
    [currentBalance, annualSavings, currentIncome, desiredIncome,
     yearsToRetirement, yearsOfRetirementIncome, preReturn, postReturn, inflation]);

  const trajectory = useMemo(() => buildTrajectory(inputs, results),
    [currentBalance, annualSavings, yearsToRetirement, yearsOfRetirementIncome,
     preReturn, postReturn, inflation, results.balanceNeeded, results.incomeGoalFuture,
     results.projectedBalance, results.projectedRetirementIncome]);

  const fmt = v => "$"+Math.round(v).toLocaleString();
  const fmtM = v => "$"+(v/12).toLocaleString(undefined,{maximumFractionDigits:0})+" / mo";
  const fmtPct = v => (v*100).toFixed(1)+"%";
  const today = new Date().toLocaleDateString("en-US",{year:"numeric",month:"long",day:"numeric"});
  const clientDisplay = clientFirst ? `${clientFirst} ${clientLast}`.trim() : "Client";
  const retirementYear = new Date().getFullYear() + yearsToRetirement;
  const endAge = targetRetirementAge + yearsOfRetirementIncome;
  const endYear = retirementYear + yearsOfRetirementIncome;

  const emailBody =
`Retirement Goal Analysis Summary
Prepared by: ${agentName || "[Agent Name]"} | Agent Code: ${agentCode || "[Code]"} | GO: ${goName || "[GO]"}
Date: ${today}

CLIENT: ${clientDisplay} (age ${currentAge})

─── INCOME GOAL ───
Current Income: ${fmt(currentIncome)} / yr
Desired Income in Retirement (2026 dollars): ${fmt(desiredIncome)} / yr ${desiredMode==="percent"?`(${(replacementPct*100).toFixed(0)}% replacement)`:""}
Inflation-Adjusted Income Goal at Retirement (${retirementYear}): ${fmt(results.incomeGoalFuture)} / yr

─── GOAL TRAJECTORY ───
Target Retirement Age: ${targetRetirementAge} (starting ${retirementYear})
Years of Retirement Income: ${yearsOfRetirementIncome} yrs (until age ${endAge}, ${endYear})
Assumed Pre-Retirement Annual Rate of Return: ${fmtPct(preReturn)}
Assumed Post-Retirement Annual Rate of Return: ${fmtPct(postReturn)}
Inflation Rate: ${fmtPct(inflation)}

─── ASSETS & SAVINGS ───
Current Asset Balance: ${fmt(currentBalance)}
Current Retirement Savings (Inflow): ${fmt(annualSavings)} / yr (${fmtM(annualSavings)})

─── RESULTS ───
Balance Needed at Retirement: ${fmt(results.balanceNeeded)}
Projected Balance at Retirement: ${fmt(results.projectedBalance)}
Projected Balance Shortfall: ${results.goalMet ? "Goal Is Met" : fmt(results.balanceShortfall)}
Projected Retirement Income (first year, from all assets): ${fmt(results.projectedRetirementIncome)} / yr
Projected Income Shortfall: ${results.goalMet ? "Goal Is Met" : fmt(results.incomeShortfall)+" / yr"}
Required Retirement Savings (Inflow) to Reach Goal: ${fmt(results.requiredSavings)} / yr
Additional Savings Needed: ${results.goalMet ? "$0 — Goal Is Met" : fmt(results.additionalSavingsNeeded)+" / yr"}

─── DISCLAIMER ───
This illustration is for educational and planning purposes only.
Not legal, tax, insurance, investment, or estate planning advice.
All values are estimates based on inputs provided and simplified growing-annuity methodology.
Consult qualified advisors before implementing any planning strategies.
Generated by RealEstate-Analytics.ai | ${today}`;

  const stepBtn = (n, label) => (
    <button onClick={()=>setActiveStep(n)}
      style={{padding:"10px 20px",border:"none",cursor:"pointer",fontSize:13,fontWeight:700,
        background:activeStep===n?C.blue:"transparent",
        color:activeStep===n?C.white:C.muted,
        borderBottom:activeStep===n?`3px solid ${C.blueLt}`:"3px solid transparent",
        borderRadius:activeStep===n?"6px 6px 0 0":"0"}}>
      {label}
    </button>
  );

  return (
    <div style={{fontFamily:"'Calibri','Segoe UI',sans-serif",background:C.bg,color:C.white,minHeight:"100vh"}}>

      {/* Header */}
      <div style={{background:C.panel,borderBottom:`3px solid ${C.blue}`,padding:"14px 24px",
        display:"flex",justifyContent:"space-between",alignItems:"center"}}>
        <div>
          <div style={{fontSize:10,color:C.blue,letterSpacing:3,textTransform:"uppercase"}}>RealEstate-Analytics.ai</div>
          <div style={{fontSize:19,fontWeight:700,fontFamily:"Georgia,serif"}}>
            🏝️ Retirement Goal Analyzer — APG Workflow
          </div>
          <div style={{fontSize:11,color:C.muted}}>
            Retirement Needs &amp; Assumptions | Live Sliders | NYL Advanced Planning Group
          </div>
        </div>
        <div style={{fontSize:11,color:C.muted}}>👤 {userName.charAt(0).toUpperCase()+userName.slice(1)}</div>
      </div>

      {/* Strategy Banner */}
      <div style={{background:"#1a3a5c",borderLeft:`4px solid ${C.gold}`,padding:"12px 24px",fontSize:13}}>
        💡 <strong>Why this exists:</strong> The stock GuideMe retirement assessment PDF is a static snapshot — every "what if"
        means going back to your desk. Drag the sliders below and the goal trajectory, shortfall, and required savings
        <strong> recalculate instantly</strong>, live in front of the client.
      </div>

      {/* Step tabs */}
      <div style={{background:C.panel,borderBottom:`1px solid ${C.border}`,padding:"0 24px",display:"flex",gap:4}}>
        {stepBtn(1,"Step 1 — Client & Goal Info")}
        {stepBtn(2,"Step 2 — Assumptions & Results")}
        {stepBtn(3,"Step 3 — Send to APG")}
      </div>

      <div style={{padding:"24px",maxWidth:1200,margin:"0 auto"}}>

        {/* ── STEP 1 ── */}
        {activeStep===1 && <>
          <SectionHeader caption="Mirrors the GuideMe Retirement Assessment intake — Agent, Client, and Income Goal">
            Step 1 — Client, Agent &amp; Income Goal
          </SectionHeader>

          <div style={{background:"#0d2010",borderRadius:8,padding:"10px 16px",
            border:"1px solid rgba(46,204,138,0.4)",marginBottom:16,display:"flex",alignItems:"center",gap:10}}>
            <span style={{fontSize:16}}>🔒</span>
            <span style={{fontSize:12,color:"#2ECC8A"}}>
              <strong>Privacy Notice:</strong> Client data is never transmitted or stored. All calculations run locally in your browser. Closing this tab clears all data completely.
            </span>
          </div>

          {/* Agent */}
          <div style={{background:C.panel,borderRadius:10,padding:"16px 20px",
            border:`1px solid ${C.border}`,marginBottom:20}}>
            <div style={{fontSize:13,color:C.blue,fontWeight:700,marginBottom:14}}>👤 Agent Information</div>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:16}}>
              <TextInput label="Agent Name" value={agentName} onChange={setAgentName} placeholder="Full name"/>
              <TextInput label="Agent Code" value={agentCode} onChange={setAgentCode} placeholder="Agent code"/>
              <TextInput label="GO Name" value={goName} onChange={setGoName} placeholder="General Office name"/>
            </div>
          </div>

          {/* Client */}
          <div style={{background:C.panel,borderRadius:10,padding:"16px 20px",
            border:`1px solid ${C.border}`,marginBottom:20}}>
            <div style={{fontSize:13,color:C.blue,fontWeight:700,marginBottom:14}}>🧑 Client Information</div>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:16}}>
              <TextInput label="First Name" value={clientFirst} onChange={setClientFirst} placeholder="First name"/>
              <TextInput label="Last Name" value={clientLast} onChange={setClientLast} placeholder="Last name"/>
              <NumInput label="Current Age" value={currentAge} onChange={setCurrentAge} min={18} max={80} step={1} prefix=""/>
            </div>
          </div>

          {/* Income Goal */}
          <div style={{background:C.panel,borderRadius:10,padding:"16px 20px",
            border:`1px solid ${C.border}`,marginBottom:20}}>
            <div style={{fontSize:13,color:C.blue,fontWeight:700,marginBottom:14}}>🎯 Income Goal</div>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:24}}>
              <div>
                <NumInput label="Current Income ($/yr)" value={currentIncome} onChange={setCurrentIncome} step={5000}/>
                <SelectInput label="Desired Income in Retirement — Entry Mode" value={desiredMode==="percent"?"% of Current Income":"$ Amount"}
                  options={["% of Current Income","$ Amount"]}
                  onChange={v=>setDesiredMode(v==="% of Current Income"?"percent":"dollar")}/>
                {desiredMode==="percent" ? (
                  <SliderRow label="Desired Income as % of Current Income" value={replacementPct}
                    min={0.3} max={2} step={0.05} display={v=>(v*100).toFixed(0)+"%"} onChange={setReplacementPct}/>
                ) : (
                  <NumInput label="Desired Income in Retirement ($/yr)" value={desiredIncomeDollar}
                    onChange={setDesiredIncomeDollar} step={5000}/>
                )}
                <div style={{fontSize:11,color:C.muted,marginTop:2}}>
                  = <strong style={{color:C.goldLt}}>{fmt(desiredIncome)}</strong> / yr in 2026 dollars
                </div>
              </div>
              <div>
                <NumInput label="Target Retirement Age" value={targetRetirementAge} onChange={setTargetRetirementAge}
                  min={45} max={80} step={1} prefix=""
                  sub={`starting in ${retirementYear}`}/>
                <NumInput label="Years of Retirement Income" value={yearsOfRetirementIncome} onChange={setYearsOfRetirementIncome}
                  min={5} max={40} step={1} prefix=""
                  sub={`until age ${endAge}`}/>
                <div style={{fontSize:10,color:C.muted,marginTop:4}}>
                  Years until retirement: <strong style={{color:C.white}}>{yearsToRetirement} yrs</strong>
                </div>
              </div>
            </div>
          </div>

          <button onClick={()=>setActiveStep(2)}
            style={{padding:"12px 32px",background:C.blue,border:"none",color:C.white,
              borderRadius:8,cursor:"pointer",fontSize:14,fontWeight:700}}>
            Continue to Step 2 →
          </button>
        </>}

        {/* ── STEP 2 ── */}
        {activeStep===2 && <>
          <SectionHeader caption="Assets, savings, and rate assumptions — drag any slider to see the goal trajectory update live">
            Step 2 — Assumptions, Assets &amp; Results
          </SectionHeader>

          <div style={{display:"grid",gridTemplateColumns:"320px 1fr",gap:20}}>
            <div>
              <div style={{background:C.panel,borderRadius:10,padding:"16px",
                border:`1px solid ${C.border}`,marginBottom:16}}>
                <div style={{fontSize:12,color:C.blue,fontWeight:700,marginBottom:12}}>
                  💰 Assets Assigned to Retirement Goal
                </div>
                <NumInput label="Current Asset Balance ($)" value={currentBalance} onChange={setCurrentBalance} step={10000}/>
                <NumInput label="Current Retirement Savings — Inflow ($/yr)" value={annualSavings} onChange={setAnnualSavings}
                  step={1000} sub={fmtM(annualSavings)}/>
              </div>

              <div style={{background:C.panel,borderRadius:10,padding:"16px",
                border:`1px solid ${C.border}`,marginBottom:16}}>
                <div style={{fontSize:12,color:C.blue,fontWeight:700,marginBottom:12}}>
                  📈 Rate Assumptions
                </div>
                <SliderRow label="Assumed Pre-Retirement Annual Rate of Return"
                  value={preReturn} min={0} max={0.15} step={0.005}
                  display={v=>(v*100).toFixed(1)+"%"} onChange={setPreReturn}/>
                <SliderRow label="Assumed Post-Retirement Annual Rate of Return"
                  value={postReturn} min={0} max={0.12} step={0.005}
                  display={v=>(v*100).toFixed(1)+"%"} onChange={setPostReturn}/>
                <SliderRow label="Inflation Rate"
                  value={inflation} min={0} max={0.06} step={0.0025}
                  display={v=>(v*100).toFixed(2)+"%"} onChange={setInflation}/>
              </div>

              <div style={{background: results.goalMet ? "#0d2010" : "#2a1414",borderRadius:10,padding:"16px",
                border:`1px solid ${results.goalMet ? "rgba(46,204,138,0.4)" : "rgba(255,107,107,0.4)"}`}}>
                <div style={{fontSize:13,fontWeight:700,color: results.goalMet ? C.greenDk : C.red}}>
                  {results.goalMet ? "✅ You're in Great Shape — Goal Is Met" : "⚠️ Projected Shortfall — Adjust Assumptions"}
                </div>
              </div>
            </div>

            <div>
              {/* Key metrics */}
              <div style={{display:"flex",flexWrap:"wrap",gap:10,marginBottom:16}}>
                <MetricCard label="Inflation-Adj. Income Goal" value={fmt(results.incomeGoalFuture)} color={C.blueLt}
                  sub={`in ${retirementYear} dollars`}/>
                <MetricCard label="Projected Retirement Income" value={fmt(results.projectedRetirementIncome)}
                  color={results.goalMet?C.greenDk:C.orange} sub="from all assets, first year"/>
                <MetricCard label="Balance Needed at Retirement" value={fmt(results.balanceNeeded)} color={C.white}
                  sub={`by ${retirementYear}`}/>
                <MetricCard label="Projected Balance" value={fmt(results.projectedBalance)}
                  color={results.goalMet?C.greenDk:C.orange} sub={`by ${retirementYear}`}/>
                <MetricCard label="Balance Shortfall" value={results.goalMet?"Goal Is Met":fmt(results.balanceShortfall)}
                  color={results.goalMet?C.greenDk:C.red}/>
                <MetricCard label="Required Savings (Inflow)" value={fmt(results.requiredSavings)+"/yr"}
                  color={C.white} sub={`current: ${fmt(annualSavings)}/yr`}/>
              </div>

              <div style={{background:C.panel,borderRadius:10,padding:"16px",
                border:`1px solid ${C.border}`,marginBottom:16}}>
                <div style={{fontSize:13,color:C.blue,fontWeight:700,marginBottom:12}}>
                  📊 Goal Trajectory — Retirement Goal vs. Current Trajectory
                </div>
                <div style={{background:"#070f1e",borderRadius:8,padding:"10px 6px"}}>
                  <TrajectoryChart data={trajectory} retireYearIdx={yearsToRetirement}
                    curAge={currentAge} retireAge={targetRetirementAge} endAge={endAge}/>
                </div>
                <div style={{display:"flex",gap:16,marginTop:10,flexWrap:"wrap",fontSize:10,color:C.muted}}>
                  <div>① Today — age {currentAge}, balance {fmt(currentBalance)}</div>
                  <div>② Retirement starts — age {targetRetirementAge} ({retirementYear})</div>
                  <div>③ Retirement ends — age {endAge} ({endYear})</div>
                </div>
              </div>

              {/* Formula Methodology */}
              <div style={{background:C.panel,borderRadius:10,padding:"16px",border:`1px solid ${C.border}`}}>
                <div style={{fontSize:13,color:C.blue,fontWeight:700,marginBottom:10}}>📐 Formula Methodology</div>
                <table style={{width:"100%",borderCollapse:"collapse",fontSize:11}}>
                  <thead>
                    <tr style={{background:C.cardLt}}>
                      {["Formula","Expression","Notes"].map(h=>(
                        <th key={h} style={{padding:"6px 8px",color:C.muted,textAlign:"left"}}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      ["Income goal (inflation-adj.)","Desired income × (1 + inflation)^years to retirement","2026 dollars → retirement-year dollars"],
                      ["Balance needed at retirement","Growing annuity-due PV of income goal, growth = inflation, discount = post-return, over N years","Solves for balance that funds an inflation-escalating income stream"],
                      ["Projected balance at retirement","Current balance FV + growing annuity-due FV of savings","Savings assumed to grow with inflation (wage growth)"],
                      ["Projected retirement income","Projected balance ÷ growing-annuity-due PV factor","First-year sustainable withdrawal"],
                      ["Additional savings needed","Balance shortfall ÷ growing annuity-due FV factor","Solves for extra annual savings to close the gap"],
                    ].map(([f,e,s],i)=>(
                      <tr key={i} style={{borderBottom:`1px solid ${C.grid}`,
                        background:i%2===0?"transparent":"rgba(26,58,92,0.3)"}}>
                        <td style={{padding:"6px 8px",color:C.white}}>{f}</td>
                        <td style={{padding:"6px 8px",color:C.goldLt,fontFamily:"monospace"}}>{e}</td>
                        <td style={{padding:"6px 8px",color:C.muted}}>{s}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div style={{fontSize:10,color:C.muted,marginTop:8}}>
                  Illustrative methodology only — a simplified growing-annuity model. Not a replica of any
                  proprietary insurer calculation engine. Results are estimates and not guaranteed.
                </div>
              </div>
            </div>
          </div>

          <div style={{display:"flex",gap:12,marginTop:16}}>
            <button onClick={()=>setActiveStep(1)}
              style={{padding:"12px 24px",background:"transparent",border:`1px solid ${C.blue}`,
                color:C.blue,borderRadius:8,cursor:"pointer",fontSize:13,fontWeight:700}}>
              ← Back to Step 1
            </button>
            <button onClick={()=>setActiveStep(3)}
              style={{padding:"12px 32px",background:C.blue,border:"none",color:C.white,
                borderRadius:8,cursor:"pointer",fontSize:14,fontWeight:700}}>
              Continue to Step 3 →
            </button>
          </div>
        </>}

        {/* ── STEP 3 ── */}
        {activeStep===3 && <>
          <SectionHeader caption="Generate a pre-formatted submission to send to the NYL APG team for a full illustration.">
            Step 3 — Send to APG Team
          </SectionHeader>

          <div style={{marginBottom:20}}>
            <div style={{background:C.panel,borderRadius:10,padding:"16px",border:`1px solid ${C.border}`}}>
              <div style={{fontSize:13,color:C.blue,fontWeight:700,marginBottom:12}}>📧 Submit to NYL APG</div>
              <TextInput label="APG Email Address" value={apgEmail} onChange={setApgEmail}/>
              <button onClick={()=>{
                const subj = encodeURIComponent(`Retirement Goal Analysis — ${clientDisplay} — ${today}`);
                const body = encodeURIComponent(emailBody);
                window.open(`mailto:${apgEmail}?subject=${subj}&body=${body}`);
              }} style={{width:"100%",padding:"11px",background:"#1a4a2a",border:`1px solid ${C.greenDk}`,
                color:C.greenDk,borderRadius:8,cursor:"pointer",fontSize:13,fontWeight:700}}>
                📤 Open Email to APG
              </button>
            </div>
          </div>

          <div style={{background:C.panel,borderRadius:10,padding:"16px",border:`1px solid ${C.border}`,marginBottom:20}}>
            <div style={{fontSize:13,color:C.blue,fontWeight:700,marginBottom:10}}>
              📋 Full Retirement Goal Submission Summary (copy/paste)
            </div>
            <textarea readOnly value={emailBody}
              style={{width:"100%",height:400,background:C.card,border:`1px solid ${C.border}`,
                borderRadius:6,padding:"10px",color:C.white,fontSize:11,
                fontFamily:"monospace",resize:"vertical",outline:"none"}}/>
          </div>

          <div style={{background:"#1a1a2e",borderRadius:10,padding:"16px",
            border:"1px solid rgba(255,107,107,0.3)",marginBottom:20}}>
            <div style={{fontSize:12,color:C.red,fontWeight:700,marginBottom:8}}>⚠️ Important Disclaimer</div>
            <div style={{fontSize:11,color:C.muted,lineHeight:1.6}}>
              This prototype is for educational and planning illustration purposes only.
              It does not provide legal, tax, insurance, investment, or financial planning advice.
              All outputs are simplified estimates based on user-entered assumptions and are not guaranteed.
              Actual account growth, tax treatment, and retirement income may differ materially from projections shown here.
              Users should review all decisions with qualified tax advisors, CPAs, and licensed financial professionals.
              New York Life Insurance Company, its agents and employees may not provide legal,
              tax or accounting advice. © New York Life Insurance Company.
            </div>
          </div>

          <button onClick={()=>setActiveStep(2)}
            style={{padding:"12px 24px",background:"transparent",border:`1px solid ${C.blue}`,
              color:C.blue,borderRadius:8,cursor:"pointer",fontSize:13,fontWeight:700}}>
            ← Back to Step 2
          </button>
        </>}

      </div>
    </div>
  );
}

// ─── Root ─────────────────────────────────────────────────────────────────────
export default function App() {
  const [user, setUser] = useState(null);
  if (!user) return <GateScreen onAuth={setUser}/>;
  return <RetirementApp userName={user}/>;
}
