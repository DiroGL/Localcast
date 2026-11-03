// Catalogue labels, alternative names and topics. These are search relationships,
// never a statement that a broadcaster currently owns rights to a competition.
export const SEARCH_RELATIONS: { aliases: string[]; terms: string[] }[] = [];
function family(aliases: string, terms = aliases) {
  SEARCH_RELATIONS.push({ aliases: aliases.split('|'), terms: terms.split('|') });
}
// Competitions and sports (Spanish, English, abbreviations and familiar names).
family(
  'champions|la champions|champions league|liga de campeones|uefa champions league|ucl|copa de europa',
  'champions|liga de campeones|liga campeones|ucl',
);
family('europa league|liga europa|uel|copa de la uefa', 'europa league|liga europa|uefa');
family('conference league|liga conferencia|uecl', 'conference|conferencia');
family(
  'la liga|laliga|liga española|primera division|liga santander|liga ea sports',
  'laliga|la liga|liga española|liga ea sports',
);
family(
  'segunda division|liga hypermotion|liga smartbank|segunda española',
  'hypermotion|segunda division|smartbank',
);
family('premier|premier league|liga inglesa', 'premier|liga inglesa');
family('bundesliga|liga alemana', 'bundesliga|liga alemana');
family('serie a|calcio|liga italiana', 'serie a|calcio|liga italiana');
family('ligue 1|liga francesa', 'ligue|liga francesa');
family('liga portuguesa|primeira liga|liga portugal', 'liga portugal|primeira|liga portuguesa');
family('copa del rey|copa de españa', 'copa del rey|copa españa');
family('mundial de futbol|copa del mundo de futbol|fifa world cup', 'mundial|world cup|fifa');
family('eurocopa|uefa euro', 'eurocopa|uefa euro');
family('copa america|conmebol', 'copa america|conmebol');
family('libertadores|copa libertadores', 'libertadores');
family(
  'futbol|football|soccer|balompie|partidos de futbol',
  'futbol|football|soccer|liga|champions|premier|gol|deportes',
);
family('futbol femenino|liga f|womens football', 'liga f|futbol femenino|womens football');
family('futbol sala|futsal', 'futsal|futbol sala');
family(
  'baloncesto|basket|basketball|basquet|basquetbol',
  'baloncesto|basket|basketball|nba|acb|euroliga|deportes',
);
family('nba|wnba|basket americano', 'nba|wnba|baloncesto');
family('acb|liga endesa|basket español', 'acb|liga endesa|baloncesto');
family('euroliga|euroleague|eurocup', 'euroliga|euroleague|eurocup|baloncesto');
family(
  'tenis|tennis|atp|wta|grand slam',
  'tenis|tennis|atp|wta|wimbledon|roland garros|eurosport|deportes',
);
family(
  'roland garros|wimbledon|us open|australian open|open de australia',
  'roland garros|wimbledon|us open|australian open|tenis|eurosport',
);
family('padel|paddle|premier padel|world padel tour|wpt', 'padel|paddle|deportes');
family('formula 1|formula uno|f1|gran circo', 'f1|formula 1|formula uno');
family('formula 2|f2|formula 3|f3', 'formula|f2|f3');
family(
  'motogp|moto gp|motociclismo|moto2|moto3|motos',
  'motogp|moto gp|motociclismo|moto2|moto3|superbike',
);
family(
  'motor|automovilismo|carreras de coches|motorsport',
  'motor|f1|formula|motogp|rally|nascar|indycar',
);
family('rally|rallies|wrc|dakar', 'rally|wrc|dakar|motor');
family('nascar|indycar|wec|le mans|resistencia', 'nascar|indycar|wec|le mans|motor');
family(
  'ciclismo|cycling|bicicletas|tour de francia|giro de italia|vuelta a españa',
  'ciclismo|cycling|tour|giro|vuelta|eurosport|deportes',
);
family('boxeo|boxing|pugilismo', 'boxeo|boxing|fight|deportes');
family('ufc|mma|artes marciales mixtas|bellator|combate', 'ufc|mma|bellator|fight|combate');
family('lucha libre|wrestling|wwe|aew', 'wrestling|wwe|aew|lucha');
family('golf|pga|ryder cup', 'golf|pga|ryder');
family('rugby|seis naciones|six nations', 'rugby|six nations|seis naciones|deportes');
family(
  'futbol americano|american football|nfl|super bowl|superbowl',
  'nfl|futbol americano|super bowl|superbowl',
);
family('beisbol|baseball|mlb', 'beisbol|baseball|mlb');
family('hockey hielo|ice hockey|nhl', 'nhl|hockey');
family('balonmano|handball', 'balonmano|handball|deportes');
family('voleibol|volleyball|voley|volley', 'voleibol|volleyball|voley|deportes');
family('atletismo|athletics|maraton|running', 'atletismo|athletics|maraton|eurosport|deportes');
family('natacion|swimming|waterpolo|deportes acuaticos', 'natacion|swimming|waterpolo|deportes');
family('esqui|ski|snowboard|deportes de invierno', 'esqui|ski|snowboard|eurosport|deportes');
family(
  'juegos olimpicos|olimpiadas|olympics|jjoo',
  'olimpicos|olimpiadas|olympics|eurosport|deportes',
);
family(
  'deporte|deportes|sports|sport|polideportivo',
  'deportes|sports|sport|teledeporte|tdp|eurosport',
);
family('toros|tauromaquia|corridas|toreo', 'toros|toro|tauromaquia');
family('pesca|fishing|caza|hunting', 'pesca|fishing|caza|hunting|iberalia');
family('esports|e sports|deportes electronicos|videojuegos|gaming', 'esports|gaming|videojuegos');
family('real madrid|el madrid|realmadrid|rmtv|madridistas', 'real madrid|realmadrid|rmtv');
family('barça|barca|barcelona fc|fc barcelona|cules|el barsa', 'barça|barca|barcelona|barcatv');
family('atleti|atletico de madrid|atletico madrid', 'atletico madrid|atletico de madrid|atleti');
// Broadcasters: names and spelling variants, without inferred broadcasting rights.
family('movistar|movistar plus|movistarplus|m plus|m+', 'movistar|m plus|m+');
family('dazn|daz n|dasn', 'dazn');
family('eurosport|euro sport', 'eurosport|euro sport');
family('teledeporte|tve deportes|tdp', 'teledeporte|tdp');
family('la uno|la primera|tve1|tve 1|la 1', 'la 1|tve1|tve 1');
family('la dos|tve2|tve 2|la 2', 'la 2|tve2|tve 2');
family('antena tres|antena3|antena 3|a3', 'antena 3|antena3');
family('tele cinco|telecinco|t5', 'telecinco|tele cinco');
family('la sexta|lasexta', 'la sexta|lasexta');
family('cuatro|cuatro tv', 'cuatro');
family('canal sur|canalsur|andalucia tv', 'canal sur|canalsur|andalucia');
family('tv3|televisio de catalunya|cataluña tv', 'tv3|catalunya');
family('telemadrid|tele madrid', 'telemadrid|tele madrid');
family('tv galicia|tvg|television de galicia', 'tvg|galicia');
family('etb|eitb|euskal telebista', 'etb|eitb');
family('aragon tv|aragontv', 'aragon');
family('canarias tv|television canaria', 'canaria|canarias');
family('bbc|british broadcasting', 'bbc');
family('cnn|cable news network', 'cnn');
family(
  'noticias|news|informativos|actualidad|telediario',
  'noticias|news|informativos|cnn|bbc|24h|24 horas|euronews',
);
family(
  'infantil|infantiles|niños|niñas|kids|dibujos|dibujos animados|peques',
  'infantil|kids|dibujos|clan|boing|nickelodeon|disney|cartoon|baby',
);
family(
  'documental|documentales|documentary|documentaries|docus',
  'documental|documentales|documentary|discovery|national geographic|nat geo|historia|odisea',
);
family(
  'naturaleza|nature|animales|animals|vida salvaje|wildlife',
  'naturaleza|nature|animales|wild|animal planet|national geographic',
);
family('historia|history|historico|historica|historicas', 'historia|history|historico|historica');
family('ciencia|science|cientifico|cientifica|tecnologia', 'ciencia|science|tecnologia|discovery');
family('musica|music|conciertos|videoclips', 'musica|music|mtv|vh1|mezzo|conciertos');
family('cocina|cooking|recetas|gastronomia', 'cocina|cooking|food|gastronomia');
family('viajes|travel|turismo', 'viajes|travel|turismo');
family('moda|fashion|estilo', 'moda|fashion|estilo');
family('comedia|comedias|comedy|humor|risa|risas|divertidas|divertidos', 'comedia|comedy|humor');
family('accion|action|adrenalina', 'accion|action');
family('aventura|aventuras|adventure', 'aventura|aventuras|adventure');
family('terror|horror|miedo|sustos|pelis de miedo', 'terror|horror');
family('suspense|suspenso|thriller|intriga', 'suspense|suspenso|thriller|intriga');
family('drama|dramaticas|dramatico', 'drama|dramatico');
family('romance|romantica|romanticas|romantico|amor', 'romance|romantica|romantico|amor');
family(
  'ciencia ficcion|science fiction|sci fi|scifi|ficcion cientifica',
  'ciencia ficcion|science fiction|sci fi|scifi',
);
family('fantasia|fantastico|fantastica|fantasy|magia', 'fantasia|fantastico|fantasy|magia');
family('animacion|animation|animadas|animados', 'animacion|animation|animated');
family('anime|manga|animacion japonesa', 'anime|manga');
family(
  'familia|familiar|familiares|family|para toda la familia',
  'familiar|familia|family|infantil',
);
family(
  'crimen|crime|criminal|criminales|policiaco|policial|detectives',
  'crimen|crime|criminal|policial|policiaco',
);
family('misterio|mystery|enigmas', 'misterio|mystery');
family('guerra|belico|belica|belicas|war', 'guerra|belico|belica|war');
family('oeste|western|vaqueros', 'western|oeste|vaqueros');
family('musical|musicales|musicals', 'musical|musicales');
family('biografia|biografica|biopic|biography', 'biografia|biografica|biopic');
family('realidad|reality|realities|telerrealidad', 'reality|realities|telerrealidad');
family('telenovelas|novelas|culebrones|soap opera', 'telenovelas|novelas|soap');
family('coreanas|k drama|kdrama|doramas', 'coreana|coreanas|kdrama|doramas');
family('turcas|turca|dizi', 'turca|turcas|dizi');
family('superheroes|super heroes|superhero|superheroe', 'superheroes|superhero|marvel|dc comics');
family(
  'marvel|mcu|universo marvel',
  'marvel|avengers|vengadores|iron man|thor|capitan america|guardianes de la galaxia',
);
family('dc comics|universo dc|dceu', 'dc comics|batman|superman|wonder woman|liga de la justicia');
// Known title translations and franchise names. Matching is still against real local labels.
family(
  'harry potter|hp|hogwarts|el niño mago',
  'harry potter|hogwarts|animales fantasticos|fantastic beasts',
);
family(
  'el señor de los anillos|señor de los anillos|los anillos|lotr|lord of the rings|tolkien',
  'señor de los anillos|lord of the rings|hobbit|anillos de poder|rings of power',
);
family(
  'star wars|guerra de las galaxias|la guerra de las galaxias',
  'star wars|guerra de las galaxias|mandalorian|andor|ahsoka',
);
family('star trek|viaje a las estrellas', 'star trek|viaje a las estrellas');
family(
  'juego de tronos|game of thrones|got',
  'juego de tronos|game of thrones|house of the dragon|casa del dragon',
);
family('la casa de papel|money heist', 'casa de papel|money heist|berlin');
family('vengadores|avengers|los vengadores', 'vengadores|avengers');
family('spiderman|spider man|hombre araña|el hombre araña', 'spiderman|spider man|hombre araña');
family('batman|caballero oscuro|the dark knight', 'batman|caballero oscuro|dark knight');
family(
  'fast and furious|fast furious|a todo gas|rapidos y furiosos',
  'fast furious|fast and furious|todo gas|rapidos furiosos',
);
family(
  'jurassic park|parque jurasico|jurassic world|mundo jurasico',
  'jurassic|parque jurasico|mundo jurasico',
);
family('mision imposible|mission impossible', 'mision imposible|mission impossible');
family('piratas del caribe|pirates of the caribbean', 'piratas caribe|pirates caribbean');
family('walking dead|the walking dead|twd', 'walking dead');
family('stranger things|cosas extrañas', 'stranger things');
family('breaking bad|better call saul', 'breaking bad|better call saul');
family('one piece|wan pis', 'one piece');
family('dragon ball|bola de dragon|bolas de dragon', 'dragon ball|bola dragon');
family('pokemon|pokémon', 'pokemon');
family(
  'shingeki no kyojin|attack on titan|ataque a los titanes',
  'shingeki|attack titan|ataque titanes',
);
family(
  'kimetsu no yaiba|demon slayer|guardianes de la noche',
  'kimetsu|demon slayer|guardianes noche',
);
family('la patrulla canina|patrulla canina|paw patrol', 'patrulla canina|paw patrol');
family('peppa pig|pepa pig', 'peppa|pepa');
family('bob esponja|spongebob', 'bob esponja|spongebob');
family('los simpson|los simpsons|the simpsons|simpsons', 'simpson|simpsons');
family('padre de familia|family guy', 'padre familia|family guy');
family('friends|colegas', 'friends');
family(
  'como conoci a vuestra madre|how i met your mother|himym',
  'conoci vuestra madre|how i met your mother',
);
family('el padrino|the godfather', 'padrino|godfather');
family('cadena perpetua|the shawshank redemption', 'cadena perpetua|shawshank redemption');
family('el caballero oscuro|the dark knight', 'caballero oscuro|dark knight|batman');
family('origen|inception', 'origen|inception');
family('interstellar|interestelar', 'interstellar|interestelar');
family(
  'regreso al futuro|volver al futuro|back to the future',
  'regreso futuro|volver futuro|back to the future',
);
family('solo en casa|mi pobre angelito|home alone', 'solo casa|pobre angelito|home alone');
family('jungla de cristal|duro de matar|die hard', 'jungla cristal|duro matar|die hard');
family('terminator|exterminador', 'terminator|exterminador');
family('alien|aliens|el octavo pasajero', 'alien|aliens|octavo pasajero');
family('depredador|predator', 'depredador|predator');
family('toy story|historia de juguetes', 'toy story|historia juguetes');
family('frozen|el reino del hielo', 'frozen|reino hielo');
family('rey leon|el rey leon|the lion king', 'rey leon|lion king');
family('la bella y la bestia|beauty and the beast', 'bella bestia|beauty beast');
family('vaiana|moana', 'vaiana|moana');
family('zootropolis|zootopia', 'zootropolis|zootopia');
family('del reves|intensamente|inside out', 'del reves|intensamente|inside out');
family('los increibles|the incredibles', 'increibles|incredibles');
family(
  'buscando a nemo|finding nemo|buscando a dory|finding dory',
  'buscando nemo|finding nemo|buscando dory|finding dory',
);
family('la sirenita|the little mermaid', 'sirenita|little mermaid');
family('la cenicienta|cinderella', 'cenicienta|cinderella');
family('blancanieves|snow white', 'blancanieves|snow white');
family('rapunzel|enredados|tangled', 'rapunzel|enredados|tangled');
family(
  'mi villano favorito|gru|despicable me|minions',
  'villano favorito|gru|minions|despicable me',
);

family('netflix|net flix', 'netflix');
family('hbo|max|hbo max', 'hbo|max');
family('amazon prime|prime video|amazon video', 'amazon|prime video');
family('disney plus|disneyplus|disney', 'disney');
family('apple tv|appletv', 'apple tv|appletv');
family('paramount plus|paramountplus|paramount', 'paramount');
family(
  'español|españolas|españoles|castellano|castellanas|spanish',
  'español|españa|castellano|spanish|esp',
);
family('ingles|inglesas|ingleses|english|britanico|britanicas', 'ingles|english|british|uk');
family('frances|francesas|franceses|french', 'frances|france|french');
family('aleman|alemanas|alemanes|german|deutsch', 'aleman|german|deutsch');
family('italiano|italianas|italianos|italian', 'italiano|italia|italian');
family('portugues|portuguesas|portuguese', 'portugues|portugal|portuguese');
family('latino|latinas|latinoamericano|latam', 'latino|latina|latam');
family('japones|japonesas|japanese', 'japones|japan|japanese');
family('clasicos|clasicas|classic|classics|cine clasico', 'clasico|clasicos|classic|classics');
family('estreno|estrenos|novedades|recientes|latest', 'estreno|estrenos|novedades|latest');
family('sitcom|sitcoms|comedias de situacion', 'sitcom|comedia|comedy');
family('true crime|crimen real|crimenes reales', 'true crime|crimen|crime');
family(
  'apocalipsis|postapocaliptico|distopia|distopicas',
  'apocalipsis|distopia|walking dead|last of us',
);

export function normalizeSearch(value: string) {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
export function ftsWords(value: string) {
  return (normalizeSearch(value).match(/[\p{L}\p{N}]+/gu) || [])
    .slice(0, 12)
    .map((t) => `"${t}"*`)
    .join(' AND ');
}
// Bounded edit distance, used only for reasonably long words, never short channel numbers.
function distance(a: string, b: string, max: number) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        next[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + Number(a[i - 1] !== b[j - 1]),
      );
    if (Math.min(...next) > max) return max + 1;
    previous = next;
  }
  return previous[b.length];
}
const indexed = SEARCH_RELATIONS.flatMap((f) =>
  f.aliases.map((alias) => ({ alias: normalizeSearch(alias), terms: f.terms })),
).sort((a, b) => b.alias.length - a.alias.length);
const stop = new Set(
  'el la los las un una unos unas de del en por para con que donde como puedo podemos quiero queremos ver mirar poner buscar busca buscame muestrame muestra encontrar encuentra necesito dame algo cualquier cualquieras me apetece apetezca gustaria gusten algun alguna algunos algunas contenido contenidos disponible disponibles tengo tienes tenemos hay canal canales peli pelis pelicula peliculas serie series sobre relacionado relacionados relacionada relacionadas ahora hoy emitir emiten echan ponen estan este esta'.split(
    ' ',
  ),
);
export type SearchExpansion = {
  expression: string;
  terms: string[];
  category?: 'tv' | 'movies' | 'series';
};
export function expandSearch(
  value: string,
  vocabulary: (prefix: string) => string[] = () => [],
): SearchExpansion | null {
  const n = normalizeSearch(value).slice(0, 200);
  if (!n) return null;
  const category = /\b(pelis?|peliculas?|cine)\b/.test(n)
    ? 'movies'
    : /\b(series?)\b/.test(n)
      ? 'series'
      : /\b(canales?|deporte|deportes)\b/.test(n) ||
          /(?:donde|en que canal) (?:puedo |podemos )?(?:ver|echan|ponen|emiten)/.test(n)
        ? 'tv'
        : undefined;
  let remaining = ` ${n} `;
  const groups: string[][] = [],
    labels: string[] = [];
  for (const entry of indexed) {
    const needle = ` ${entry.alias} `;
    if (!remaining.includes(needle)) continue;
    remaining = remaining.split(needle).join(' ');
    groups.push(entry.terms);
    labels.push(entry.alias);
    if (groups.length >= 4) break;
  }
  const words = remaining
    .trim()
    .split(/\s+/)
    .filter((w) => w && !stop.has(w))
    .slice(0, 8);
  for (const word of words) {
    const variants = [word];
    if (word.length >= 4 && word.length <= 30 && !/^\d+$/.test(word)) {
      const max = word.length >= 7 ? 2 : 1;
      const possible = [
        ...new Set([
          ...indexed.filter((e) => !e.alias.includes(' ')).map((e) => e.alias),
          ...vocabulary(word[0]),
        ]),
      ];
      const corrections = possible
        .filter((w) => w !== word && w.length >= 4)
        .map((w) => ({ word: w, d: distance(word, w, max) }))
        .filter((x) => x.d <= max)
        .sort((a, b) => a.d - b.d || a.word.localeCompare(b.word))
        .slice(0, 3);
      for (const correction of corrections) {
        variants.push(correction.word);
        const known = indexed.find((e) => e.alias === correction.word);
        if (known) variants.push(...known.terms);
        labels.push(`${word} → ${correction.word}`);
      }
    }
    groups.push(variants);
  }
  // Bare requests for a media type can match its catalogue category.
  if (!groups.length)
    return category
      ? {
          expression: '',
          terms: [
            category === 'movies' ? 'películas' : category === 'series' ? 'series' : 'canales',
          ],
          category,
        }
      : null;
  const expression = groups
    .map(
      (group) =>
        '(' +
        [...new Set(group.map(ftsWords).filter(Boolean))]
          .slice(0, 24)
          .map((x) => '(' + x + ')')
          .join(' OR ') +
        ')',
    )
    .join(' AND ');
  if (expression === '(' + '(' + ftsWords(value) + ')' + ')' && !category) return null;
  return { expression, terms: [...new Set(labels.length ? labels : words)].slice(0, 8), category };
}
