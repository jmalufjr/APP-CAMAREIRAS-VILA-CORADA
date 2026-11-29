import {describe,it,expect,vi,afterEach,beforeEach} from "vitest";
import {gzipSync} from "node:zlib";
vi.mock("server-only",()=>({}));
import {dpsId,unsignedDps,verifyIssuedXml,verifyCancellation,signDps,type DpsInput} from "./invoice-transport.server";
import {OTHER_SYNTHETIC_CNPJ,SYNTHETIC_CNPJ,syntheticCertificate} from "./certificate.test-fixture";
const input:DpsInput={dpsNumber:2,competence:"2026-09-30",description:"Synthetic <stay> & service",amountCents:12345,recipient:{document:"",name:"",email:""}};
beforeEach(()=>vi.stubEnv("FISCAL_CNPJ",SYNTHETIC_CNPJ));
afterEach(()=>vi.unstubAllEnvs());
describe("production DPS contract",()=>{
  it("uses CNPJ discriminator, exact cents and escapes descriptions",()=>{
    expect(dpsId(2)).toMatch(/^DPS24142092\d{14}49002000000000000002$/);
    const xml=unsignedDps(input,new Date("2026-10-01T12:00:00Z"));
    expect(xml).toContain("<vServ>123.45</vServ>");expect(xml).toContain("Synthetic &lt;stay&gt; &amp; service");
    expect(xml).toContain("<dhEmi>2026-10-01T08:59:00-03:00</dhEmi>");
    expect(xml).not.toContain("<toma>");
    expect(unsignedDps({...input,recipient:{document:"52998224725",name:"Synthetic",email:""}})).toContain("<toma><CPF>52998224725</CPF><xNome>Synthetic</xNome></toma>");
    expect(()=>unsignedDps({...input,amountCents:1.25})).toThrow();
  });
  it("verifies exact embedded DPS, status, issuer, amount and recipient on readback",()=>{
    const key="1".repeat(50);
    const xml=`<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${key}"><nNFSe>123</nNFSe><cStat>100</cStat>${unsignedDps(input).replace(/<\?xml[^>]+>/,"")}</infNFSe></NFSe>`;
    const encode=(value:string)=>gzipSync(value).toString("base64");
    expect(verifyIssuedXml(encode(xml),key,input).number).toBe("123");
    for(const invalid of [xml.replace("123.45","123.46"),xml.replace("<cStat>100","<cStat>101"),xml.replace(dpsId(2),dpsId(3)),xml.replace("<nNFSe>123</nNFSe>","<nNFSe>123</nNFSe><nNFSe>456</nNFSe>"),`<!DOCTYPE x>${xml}`]) expect(()=>verifyIssuedXml(encode(invalid),key,input)).toThrow();
  });
  it("does not sign without validated server certificate",()=>{
    vi.stubEnv("FISCAL_NFSE_PFX_BASE64","");
    expect(()=>signDps(input)).toThrow("CERTIFICATE_MISSING");
  });
  it("le o CNPJ do emitente de FISCAL_CNPJ e gera a mesma saida, byte a byte, da versao com constante",()=>{
    // Copia literal da implementacao anterior, com a constante trocada por parametro.
    const escape=(value:string)=>value.replace(/[<>&"']/g,c=>({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;","'":"&apos;"})[c]!);
    const referenceDpsId=(cnpj:string,number:number)=>`DPS24142092${cnpj}49002${String(number).padStart(15, "0")}`;
    const referenceUnsignedDps=(cnpj:string,dps:DpsInput,now:Date)=>{
      const recipient = dps.recipient;
      const tomador = recipient.document ? `<toma><${recipient.document.length === 11 ? "CPF" : "CNPJ"}>${recipient.document}</${recipient.document.length === 11 ? "CPF" : "CNPJ"}><xNome>${escape(recipient.name)}</xNome>${recipient.email ? `<email>${escape(recipient.email)}</email>` : ""}</toma>` : "";
      const issuedAt = new Date(now.getTime() - 3 * 3600000 - 60000).toISOString().slice(0,19) + "-03:00";
      return `<?xml version="1.0" encoding="UTF-8"?><DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"><infDPS Id="${referenceDpsId(cnpj,dps.dpsNumber)}"><tpAmb>1</tpAmb><dhEmi>${issuedAt}</dhEmi><verAplic>VilaCorada-API-2</verAplic><serie>49002</serie><nDPS>${dps.dpsNumber}</nDPS><dCompet>${dps.competence}</dCompet><tpEmit>1</tpEmit><cLocEmi>2414209</cLocEmi><prest><CNPJ>${cnpj}</CNPJ><regTrib><opSimpNac>3</opSimpNac><regApTribSN>1</regApTribSN><regEspTrib>0</regEspTrib></regTrib></prest>${tomador}<serv><locPrest><cLocPrestacao>2414209</cLocPrestacao></locPrest><cServ><cTribNac>090102</cTribNac><xDescServ>${escape(dps.description)}</xDescServ></cServ></serv><valores><vServPrest><vServ>${(dps.amountCents / 100).toFixed(2)}</vServ></vServPrest><trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>1</tpRetISSQN></tribMun><tribFed><piscofins><CST>00</CST><tpRetPisCofins>0</tpRetPisCofins></piscofins></tribFed><totTrib><vTotTrib><vTotTribFed>0.00</vTotTribFed><vTotTribEst>0.00</vTotTribEst><vTotTribMun>0.00</vTotTribMun></vTotTrib></totTrib></trib></valores></infDPS></DPS>`;
    };
    const now=new Date("2026-10-01T12:00:00Z");
    const cases:DpsInput[]=[input,{...input,dpsNumber:987654,recipient:{document:"52998224725",name:"Synthetic & <Guest>",email:"guest@example.test"}},
      {...input,dpsNumber:1,amountCents:999999999999,recipient:{document:OTHER_SYNTHETIC_CNPJ,name:"Synthetic Company",email:""}}];
    for(const cnpj of [SYNTHETIC_CNPJ,OTHER_SYNTHETIC_CNPJ]){
      vi.stubEnv("FISCAL_CNPJ",cnpj);
      for(const item of cases){
        expect(Buffer.from(dpsId(item.dpsNumber)).equals(Buffer.from(referenceDpsId(cnpj,item.dpsNumber)))).toBe(true);
        expect(Buffer.from(unsignedDps(item,now)).equals(Buffer.from(referenceUnsignedDps(cnpj,item,now)))).toBe(true);
      }
    }
  });
  it("falha fechado sem FISCAL_CNPJ valido",()=>{
    for(const invalid of ["","1122233300018","11222333000182","11.222.333/0001-81","00000000000000"]){
      vi.stubEnv("FISCAL_CNPJ",invalid);
      expect(()=>dpsId(2)).toThrow("FISCAL_ENVIRONMENT_UNCONFIGURED");
      expect(()=>unsignedDps(input)).toThrow("FISCAL_ENVIRONMENT_UNCONFIGURED");
      expect(()=>signDps(input)).toThrow("FISCAL_ENVIRONMENT_UNCONFIGURED");
    }
  });
  it("so assina quando o titular do certificado e a empresa de FISCAL_CNPJ",()=>{
    const certificate=syntheticCertificate(SYNTHETIC_CNPJ);
    vi.stubEnv("FISCAL_NFSE_PFX_BASE64",certificate.base64);
    vi.stubEnv("FISCAL_NFSE_PFX_PASSPHRASE",certificate.passphrase);
    const signed=signDps(input);
    expect(signed).toContain(`<prest><CNPJ>${SYNTHETIC_CNPJ}</CNPJ>`);
    expect(signed).toContain("SignatureValue");
    vi.stubEnv("FISCAL_CNPJ",OTHER_SYNTHETIC_CNPJ);
    expect(()=>signDps(input)).toThrow("CERTIFICATE_SIGNING_FAILED");
  });
  it("validates cancellation with the exact key and both live gzip encodings",()=>{
    const key="2".repeat(50);
    const xml=`<evento xmlns="http://www.sped.fazenda.gov.br/nfse"><infEvento><pedRegEvento><infPedReg><tpAmb>1</tpAmb><chNFSe>${key}</chNFSe><e101101><xDesc>Cancelamento</xDesc></e101101></infPedReg></pedRegEvento></infEvento></evento>`;
    const compressed=gzipSync(xml).toString("base64");
    for(const arquivoXml of [compressed,Buffer.from(compressed).toString("base64")]){
      const data={tipoAmbiente:1,eventos:[{chaveAcesso:key,tipoEvento:101101,arquivoXml}]};
      expect(verifyCancellation(data,key).event).toBe(101101);
      expect(()=>verifyCancellation(data,"3".repeat(50))).toThrow();
      expect(()=>verifyCancellation({...data,tipoAmbiente:2},key)).toThrow();
    }
  });
});
