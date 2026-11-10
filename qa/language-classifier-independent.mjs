import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

// Compile the actual classifier in a small offline harness. No copied
// implementation, real lyrics, native profile, credentials or network requests.
const root = fileURLToPath(new URL('../', import.meta.url));
const harness = path.join(os.tmpdir(), 'pulse-language-independent-qa');
const en = 'I love you and come back home tonight';
const ru = 'Я люблю этот город и снова иду домой';
const es = 'Me miras y te vas a bailar conmigo';
const cases = [
  ['fifty EN/RU', `${en}\n${ru}`, 'en'],
  ['forty EN, twenty ES, forty RU', `${en}\n${en}\n${es}\n${ru}\n${ru}`, 'unknown'],
  ['same-line third language denominator', `${en} ${en} ${es} ${ru} ${ru}`, 'unknown'],
  ['Russian majority', `${ru}\n${ru}\n${en}`, 'ru'],
  ['English majority', `${en}\n${en}\n${ru}`, 'en'],
  ['uppercase HTML', '<!DOCTYPE HTML><HTML><BODY>We are sorry this page was not found please try again</BODY></HTML>', 'unknown'],
  ['HTML fragment', '<p>We are sorry this page was not found please try again later</p>', 'unknown'],
  ['plain provider error', 'We are sorry this page was not found please try again later', 'unknown'],
  ['Spanish', 'Me miras y te vas a bailar conmigo esta noche amor\n'.repeat(3), 'unknown'],
  ['French', 'Je marche dans les rues de cette ville avec toi cette nuit', 'unknown'],
  ['Portuguese', 'Eu quero ficar com você nesta noite e nunca mais ir embora', 'unknown'],
  ['German', 'Ich will heute Nacht mit dir nach Hause gehen und bei dir bleiben', 'unknown'],
  ['Ukrainian', 'Я люблю тебе і ніч сьогодні світла моє серце чує твої пісні\n'.repeat(3), 'unknown'],
  ['Belarusian', 'Я люблю цябе і гэтую ноч маё сэрца чуе твае песні сёння\n'.repeat(3), 'unknown'],
  ['Bulgarian', 'Обичам те и тази нощ ще бъдем заедно\n'.repeat(3), 'unknown'],
  ['Russian transliteration', 'moya dusha tak daleko ot tebya moya lyubov moya muzyka moya doroga\n'.repeat(3), 'unknown'],
  ['short repeated chant', 'Love me\n'.repeat(6), 'unknown'],
  ['unsegmented unsupported script', `君と一緒に夜の街を歩いている\n${en}`, 'unknown'],
  ['numbered and Russian section labels', `[Verse 1]\n${en}\n[Припев]\n${ru}`, 'en'],
  ['LRC metadata', `[ar:English Artist]\n[ti:English Song Title]\n[00:01.20]${en}\n[00:03.20]${ru}`, 'en'],
  ['inline URL is not lyrics', `${ru} https://www.example.com/lyrics/english/song/title`, 'ru'],
  ['long line cannot disappear from denominator', `${ru.repeat(1500)}\n${en}`, 'unknown'],
];
await mkdir(path.join(harness, 'src'), { recursive: true });
await writeFile(path.join(harness, 'Cargo.toml'), '[package]\nname="pulse-independent-language-qa"\nversion="0.1.0"\nedition="2021"\n[dependencies]\nserde={version="1",features=["derive"]}\nwhatlang="0.16"\n');
const source = path.join(root, 'src-tauri', 'src', 'track_language_classifier.rs').replaceAll('\\', '/');
const tuples = cases.map(([name, input, expected]) => `(${JSON.stringify(name)}, ${JSON.stringify(input)}, ${JSON.stringify(expected)})`).join(',\n');
await writeFile(path.join(harness, 'src', 'main.rs'), `#[path=${JSON.stringify(source)}] mod classifier;
fn main() {
  let cases = [${tuples}];
  let mut failures = 0;
  for (name, input, expected) in cases {
    let actual = classifier::classify_lyrics(input);
    let ok = actual.language == expected;
    failures += usize::from(!ok);
    println!("{} {} expected={} actual={} words={} share={:?}", if ok {"PASS"} else {"FAIL"}, name, expected, actual.language, actual.words, actual.english_share);
  }
  if failures > 0 { std::process::exit(1); }
}
`);
const cargo = process.platform === 'win32' ? path.join(os.homedir(), '.cargo', 'bin', 'cargo.exe') : 'cargo';
execFileSync(cargo, ['run', '--manifest-path', path.join(harness, 'Cargo.toml'), '--offline', '--quiet'], { stdio: 'inherit', windowsHide: true, env: { ...process.env, CARGO_TARGET_DIR: path.join(harness, 'target') } });
console.log(JSON.stringify({ passed: cases.length, realLyrics: false, nativeProfiles: false, network: false }));
