const HOME = 'https://vivetuavalon.com';
const INDEX = HOME + '/plan-vive-home/inscribete-en-nuestros-municipios/';
const FICHA = INDEX + 'aranjuez/';

function plain(html) {
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
    .replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ')
    .normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ').trim().toLowerCase();
}

function links(html) {
  const found = [];
  for (const match of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = match[1].replace(/&amp;/g,'&');
    const url = href.startsWith('/') ? HOME + href : href;
    if (/^https:\/\/(www\.)?vivetuavalon\.com\/plan-vive\/inscription\/?\?pack=[\w-]+$/i.test(url))
      found.push(url);
  }
  return [...new Set(found)];
}

function section(html) {
  const first = html.search(/href\s*=\s*["'][^"']*\/inscribete-en-nuestros-municipios\/aranjuez\/?["']/i);
  if (first < 0) return '';
  const tail = html.slice(html.lastIndexOf('<',first));
  const end = tail.search(/href\s*=\s*["'][^"']*\/inscribete-en-nuestros-municipios\/(?!aranjuez\/)[\w-]+\/?["']/i);
  return end < 0 ? '' : tail.slice(0,tail.lastIndexOf('<',end));
}

function classify(html) {
  const heading = plain((html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)||[])[1]||'');
  if (/inscripcion para /.test(heading) && !/\baranjuez\b/.test(heading)) return 'OTRO';
  const form = (html.match(/<form\b[^>]*\bid=["']inscription-form["'][^>]*>[\s\S]*?<\/form>/i)||[])[0]||'';
  const text = plain(form);
  if (!/^datos de inscripcion para aranjuez\b/.test(heading) ||
      !/\bpv3\s*[-–· ]*\s*lote\s*1\b/.test(text) ||
      /plazo (cerrado|finalizado)|inscripcion cerrada|proximamente/.test(plain(html))) return 'REVISAR';
  for (const field of ['doc_number','email','family_members','registration_municipality','gross_income_0']) {
    const tag = form.match(new RegExp('<(?:input|select)\\b[^>]*\\bname=["\\x27]'+field+'["\\x27][^>]*>', 'i'));
    if (!tag || /\bdisabled\b|\btype=["']hidden/i.test(tag[0])) return 'REVISAR';
  }
  return /<button\b(?![^>]*\bdisabled\b)[^>]*>[^<]*formalizar inscripci[oó]n/i.test(form) ? 'FORMULARIO' : 'REVISAR';
}
const { GITHUB_REPOSITORY, GITHUB_REPOSITORY_OWNER, GH_TOKEN } = process.env;
const issuesUrl = 'https://api.github.com/repos/' + GITHUB_REPOSITORY + '/issues';
const author = 'github-actions[bot]';

async function github(url, method='GET', payload) {
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: 'Bearer ' + GH_TOKEN,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json'
    },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    body: payload && JSON.stringify(payload)
  });
  if (!response.ok) throw Error('GitHub API ' + response.status);
  return response.json();
}

async function page(url) {
  for (let attempt=0; attempt<2; attempt++) {
    try {
      const result = await fetch(url, {
        headers: {'Cache-Control':'no-cache','Accept-Language':'es-ES,es;q=0.9'},
        signal: AbortSignal.timeout(12000)
      });
      if (result.ok && /^https:\/\/(www\.)?vivetuavalon\.com\//.test(result.url))
        return await result.text();
      console.log('Avalon HTTP',result.status);
    } catch (error) {
      console.log('Avalon',error.name);
    }
    if (!attempt) await new Promise(resolve=>setTimeout(resolve,2200));
  }
  return '';
}

async function monitor() {
  const [detail, directory] = await Promise.all([page(FICHA),page(INDEX)]);
  const card = section(directory.replace(/<!--[\s\S]*?-->/g,''));
  const detailOK = /aranjuez/.test(plain(detail)) && /pv3\s*[-–· ]*\s*lote\s*1\b/.test(plain(detail));
  const cardOK = /aranjuez/.test(plain(card));
  console.log('Ficha',detailOK,'Listado',cardOK);
  const destinations = [...new Set([...links(detail.replace(/<!--[\s\S]*?-->/g,'')),...links(card)])].slice(0,5);
  let suspicious;
  for (const url of destinations) {
    const status = classify(await page(url));
    console.log('Destino',status);
    if (status === 'FORMULARIO') return ['abierta',url];
    if (status === 'REVISAR') suspicious = url;
  }
  const activeLink = /<a\b[^>]*href=["'](?:https:\/\/(?:www\.)?vivetuavalon\.com)?\/[^"']+["'][^>]*>\s*(?:<[^>]+>\s*)*(?:inscr[ií]bete|formalizar inscripci[oó]n|solicita tu vivienda)\s*</i;
  console.log('Enlaces candidatos', destinations.length, 'Acción en la tarjeta',activeLink.test(card));
  if (suspicious || activeLink.test(card))
    return ['revisar',suspicious || FICHA];
  if (!detailOK || !cardOK) return ['parcial',FICHA];
  return ['espera',FICHA];
}

const notices = {
  prueba: ['PRUEBA de notificación de GitHub', 'Comprobación del canal de avisos. Esta prueba no anuncia una apertura.'],
  abierta: ['INSCRIPCIÓN ABIERTA · Aranjuez PV3-Lote 1', 'Avalon muestra la solicitud de Aranjuez con los campos y el botón de inscripción. Abre el enlace y revisa el municipio y las bases.'],
  revisar: ['REVISAR AHORA · Enlace de solicitud en Aranjuez', 'Hay una señal de inscripción pendiente de verificación. Comprueba el destino, el plazo y la disponibilidad.'],
  parcial: ['Vigilancia parcial · Aranjuez', 'Al menos una página no se pudo verificar tras la consulta. Comprueba la ficha oficial.']
};

async function notify(status, url) {
  const previous = await github(issuesUrl+'?state=all&creator=github-actions%5Bbot%5D&per_page=50');
  const recent = previous.filter(issue=>issue.user.login===author && !issue.pull_request);
  const marker = '<!-- avalon-'+status+' -->';
  const last = recent.find(issue=>issue.body?.includes(marker));
  if (status==='espera' || status==='abierta') {
    for (const entry of recent.filter(i=>i.state==='open' && /<!-- avalon-(parcial|revisar) -->/.test(i.body))) {
      const change = {state:'closed'};
      if (entry.number===2 && entry.body.includes('('+FICHA+')') && entry.body.includes('avalon-revisar'))
        change.title='Aviso de comprobación descartado · Sin enlace de inscripción verificado';
      await github(entry.url,'PATCH',change);
    }
    if (status==='espera') return;
  }
  if (last && (status==='prueba' || last.state==='open' && last.body.includes('('+url+')'))) return;
  if (last && status!=='parcial' && last.body.includes('('+url+')') &&
      Date.now()-Date.parse(last.created_at)<86400000) return;
  const [title,message] = notices[status];
  const time = new Intl.DateTimeFormat('es-ES',{dateStyle:'short',timeStyle:'medium',timeZone:'Europe/Madrid'}).format(new Date());
  const body = '@'+GITHUB_REPOSITORY_OWNER+' · [Abrir Avalon]('+url+')\n\n'+message+
    '\n\nComprobación '+time+' (Madrid). [Ficha de Aranjuez]('+FICHA+')\n\n'+marker;
  const issue = await github(issuesUrl,'POST',{title,body});
  console.log('Aviso',issue.html_url);
}

async function main() {
  if (process.env.PRUEBA==='true') await notify('prueba',FICHA);
  const [status,url]=await monitor();
  console.log(new Date().toISOString(),status);
  await notify(status,url);
}
if (require.main===module) main().catch(error=>{console.error(error.message);process.exitCode=1});
module.exports={classify,links,section,monitor,notify};

