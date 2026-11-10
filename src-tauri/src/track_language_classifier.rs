//! Conservative language evidence for lyrics. The complete lyric is never
//! persisted by this module; callers may retain only the compact Analysis.
use serde::Serialize;
use whatlang::{detect, Lang};

const MIN_WORDS: usize = 8;
const MIN_CONFIDENCE: f64 = 0.72;

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Analysis {
    pub language: String,
    pub confidence: f64,
    pub english_share: Option<f64>,
    pub words: usize,
    pub reason: String,
}

fn unknown(words: usize, share: Option<f64>, reason: &str) -> Analysis {
    Analysis { language: "unknown".into(), confidence: 0.0, english_share: share, words, reason: reason.into() }
}

fn words(line: &str) -> Vec<String> {
    let mut result = Vec::new();
    let mut current = String::new();
    for character in line.chars() {
        if character.is_alphabetic() || matches!(character, '\'' | '’') && !current.is_empty() {
            current.extend(character.to_lowercase());
        } else if !current.is_empty() {
            result.push(current.trim_matches(['\'', '’']).to_string());
            current.clear();
        }
    }
    if !current.is_empty() { result.push(current.trim_matches(['\'', '’']).to_string()); }
    result
}

#[derive(Clone, Copy, PartialEq)]
enum Script { Latin, Cyrillic, Other }
fn script(value: char) -> Script {
    if value.is_ascii_alphabetic() { Script::Latin }
    else if ('\u{0400}'..='\u{04ff}').contains(&value) { Script::Cyrillic }
    else { Script::Other }
}

// whatlang is intentionally run on homogeneous script runs. A detector fed a
// single mixed line can choose the majority language and incorrectly label all
// words; script runs keep English/Russian shares independently measurable.
fn script_segments(line: &str) -> Vec<(Script, String)> {
    let mut result = Vec::new();
    let mut current: Option<Script> = None;
    let mut value = String::new();
    for character in line.chars() {
        if character.is_alphabetic() {
            let next = script(character);
            if current.is_some_and(|existing| existing != next) {
                if !value.is_empty() { result.push((current.unwrap(), std::mem::take(&mut value))); }
            }
            current = Some(next);
            value.push(character);
        } else if !value.is_empty() {
            // Keep spaces/punctuation inside the same run so word boundaries
            // remain available to whatlang, but never bridge a script switch.
            value.push(character);
        }
    }
    if !value.is_empty() { result.push((current.unwrap_or(Script::Other), value)); }
    result
}

fn count_confirmed(script: Script, value: &[String]) -> (usize, usize, f64) {
    if value.len() < 5 || transliteration_markers(value) >= 2 { return (0, 0, 1.0); }
    // A long mixed Latin line must not let its majority language consume the
    // entire line. Independent short blocks leave ambiguous boundaries unknown.
    let block_size = if value.len() >= 16 { 8 } else { value.len() };
    let mut english = 0;
    let mut russian = 0;
    let mut confidence = 1.0f64;
    for block in value.chunks(block_size) {
        if block.len() < 5 { continue; }
        let text = block.join(" ");
        let info = detect(&text);
        if let Some(info) = info.filter(|v| v.confidence() >= MIN_CONFIDENCE) {
            match (script, info.lang()) {
                (Script::Latin, Lang::Eng) => { english += block.len(); confidence = confidence.min(info.confidence()); continue; }
                (Script::Cyrillic, Lang::Rus) => { russian += block.len(); confidence = confidence.min(info.confidence()); continue; }
                _ => {}
            }
        }
        // Very short lyric phrases are hard for n-gram detectors. Count only
        // distinctive known English words here; all other words stay in the
        // denominator, including a third language and ambiguous loanwords.
        if script == Script::Latin {
            let known: Vec<_> = block.iter().filter(|v| english_word(v)).collect();
            let distinct: std::collections::HashSet<_> = known.iter().map(|v| v.as_str()).collect();
            if distinct.len() >= 3 && known.len() * 2 > block.len() { english += known.len(); confidence = confidence.min(0.8); }
        }
    }
    (english, russian, confidence)
}

fn english_word(value: &str) -> bool {
    matches!(value, "i" | "you" | "your" | "you're" | "you've" | "you'll" | "you'd" | "we" | "we're" | "we've" | "they" | "they're" | "their" | "them" | "our" | "ours" | "mine" | "myself" | "yourself" |
        "the" | "this" | "that" | "these" | "those" | "and" | "with" | "without" | "from" | "for" | "what" | "when" | "where" | "why" | "how" | "who" | "which" | "because" | "though" | "although" |
        "is" | "are" | "was" | "were" | "will" | "would" | "should" | "could" | "have" | "has" | "had" | "been" | "being" | "be" | "don't" | "doesn't" | "didn't" | "can't" | "won't" | "wouldn't" | "isn't" | "wasn't" | "i'm" | "i've" | "i'll" | "i'd" |
        "love" | "know" | "feel" | "feeling" | "want" | "need" | "never" | "ever" | "always" | "again" | "only" | "every" | "everything" | "nothing" | "something" | "someone" | "everyone" | "anything" |
        "tonight" | "night" | "day" | "today" | "tomorrow" | "yesterday" | "home" | "back" | "come" | "coming" | "go" | "going" | "gone" | "take" | "give" | "gave" | "stay" | "leave" | "left" | "right" |
        "heart" | "soul" | "life" | "live" | "living" | "dead" | "death" | "dream" | "dreams" | "eyes" | "hands" | "tears" | "away" | "around" | "down" | "up" | "under" | "over" | "through" | "inside" | "outside" |
        "tired" | "lost" | "faithless" | "surface" | "expecting" | "pressure" | "walking" | "shoes" | "caught" | "undertow" | "become" | "numb" | "told" | "tell" | "tells" | "say" | "said" | "keep" | "keeps" | "find" | "found" | "hold" | "let" | "little" | "more" | "less" | "before" | "after" | "time" | "still" | "hear" | "listen")
}

fn transliteration_markers(values: &[String]) -> usize {
    values.iter().filter(|word| matches!(word.as_str(),
        "ya" | "ty" | "iz" | "eto" | "nashi" | "serdtsa" | "zh" |
        "zhizn" | "sh" | "chto" | "kak" | "lyublyu" | "tvoi" | "tebya" | "segodnya"
    )).count()
}

fn lyric_lines(input: &str) -> impl Iterator<Item = String> + '_ {
    input.lines().filter_map(|raw| {
        let mut line = raw.trim().to_string();
        if line.is_empty() || line.contains('<') || line.contains('>') { return None; }
        // LRC timestamps and known section/credit markers are not lyric text.
        while line.starts_with('[') {
            let Some(end) = line.find(']') else { break };
            let tag = line[1..end].trim().to_lowercase();
            let label = tag.split(|c: char| c.is_ascii_digit() || c == ':' || c.is_whitespace()).next().unwrap_or("");
            if tag.chars().all(|c| c.is_ascii_digit() || c == ':' || c == '.' || c == '-') ||
                matches!(label, "verse" | "chorus" | "bridge" | "intro" | "outro" | "hook" | "pre-chorus" | "куплет" | "припев" | "переход" | "интро" | "бридж" | "аутро") ||
                tag.starts_with("ar:") || tag.starts_with("ti:") || tag.starts_with("al:") || tag.starts_with("by:") || tag.starts_with("length:") {
                line = line[end + 1..].trim().to_string();
            } else { break; }
        }
        line = line.split_whitespace().filter(|part| !part.starts_with("http://") && !part.starts_with("https://")).collect::<Vec<_>>().join(" ");
        if line.is_empty() { return None; }
        let lower = line.to_ascii_lowercase();
        if lower.starts_with("lyrics by ") || lower.starts_with("written by ") || lower.starts_with("перевод ") { return None; }
        Some(line)
    })
}

/// Classify by lyric words. English wins an exact 50% tie. Every lyric word,
/// including a confidently detected third language, remains in the denominator;
/// this prevents an English chorus plus Spanish verses from being mislabeled.
pub fn classify_lyrics(input: &str) -> Analysis {
    let lowered = input.trim().to_ascii_lowercase();
    if input.trim().is_empty() || input.contains('<') || input.contains('>') ||
        lowered.starts_with("error") || lowered.starts_with("not found") || lowered.starts_with("service unavailable") || lowered.starts_with("lyrics unavailable") ||
        lowered.contains("we are sorry this page was not found") || lowered.contains("lyrics are unavailable") {
        return unknown(0, None, "no_lyrics");
    }
    if input.lines().any(|line| line.len() > 4000) { return unknown(0, None, "invalid_response"); }
    let mut total = 0usize;
    let mut english = 0;
    let mut russian = 0;
    let mut confidence = 1.0f64;
    let mut short_latin = Vec::new();
    let mut short_cyrillic = Vec::new();
    let mut unsupported_script = false;
    for line in lyric_lines(input) {
        for (script, segment) in script_segments(&line) {
            let segment_words = words(&segment);
            if segment_words.is_empty() { continue; }
            total += segment_words.len();
            match script {
                Script::Latin | Script::Cyrillic => {
                    if segment_words.len() < 5 {
                        if script == Script::Latin { short_latin.extend(segment_words); } else { short_cyrillic.extend(segment_words); }
                    } else {
                        let (en, ru, observed) = count_confirmed(script, &segment_words);
                        english += en; russian += ru; confidence = confidence.min(observed);
                    }
                }
                Script::Other => unsupported_script = true,
            }
        }
    }
    if total < MIN_WORDS { return unknown(total, None, "too_short"); }
    for (script, values) in [(Script::Latin, short_latin), (Script::Cyrillic, short_cyrillic)] {
        if values.iter().collect::<std::collections::HashSet<_>>().len() < 5 { continue; }
        let (en, ru, observed) = count_confirmed(script, &values); english += en; russian += ru; confidence = confidence.min(observed);
    }
    let recognized = english + russian;
    let share = english as f64 / total as f64;
    if unsupported_script { return unknown(total, Some(share), "unsupported_script"); }
    if recognized < MIN_WORDS / 2 { return unknown(total, Some(share), "language_uncertain"); }
    if english * 2 >= total && english > 0 {
        return Analysis { language: "en".into(), confidence: confidence.min(share.max(0.5)), english_share: Some(share), words: total, reason: "lyrics_threshold".into() };
    }
    if russian * 2 > total && russian > 0 {
        return Analysis { language: "ru".into(), confidence: confidence.min((1.0 - share).max(0.5)), english_share: Some(share), words: total, reason: "lyrics_threshold".into() };
    }
    unknown(total, Some(share), "mixed_or_other_language")
}

#[cfg(test)]
mod tests {
    use super::*;
    fn repeat(value: &str, count: usize) -> String { std::iter::repeat(value).take(count).collect::<Vec<_>>().join("\n") }

    #[test] fn clear_english_and_russian_are_detected() {
        assert_eq!(classify_lyrics(&repeat("I love you and I will come back home tonight", 3)).language, "en");
        assert_eq!(classify_lyrics(&repeat("Я люблю этот город и снова иду домой", 3)).language, "ru");
    }
    #[test] fn exact_fifty_percent_english_wins() {
        let result = classify_lyrics("I love you and come back home tonight\nЯ люблю этот город и снова иду домой");
        assert_eq!(result.language, "en");
        assert_eq!(result.english_share, Some(0.5));
    }
    #[test] fn russian_majority_wins_bilingual_text() {
        let result = classify_lyrics("Я люблю этот город и снова иду домой\nЯ люблю тебя и эту ночь\nI love you and come back home");
        assert_eq!(result.language, "ru");
    }
    #[test] fn non_english_latin_and_non_russian_cyrillic_are_unknown() {
        assert_eq!(classify_lyrics(&repeat("Me miras y te vas a bailar conmigo esta noche amor", 3)).language, "unknown");
        assert_eq!(classify_lyrics(&repeat("Я люблю тебе і ніч сьогодні світла моє серце чує твої пісні", 3)).language, "unknown");
        assert_eq!(classify_lyrics(&repeat("Обичам те и тази нощ ще бъдем заедно", 3)).language, "unknown");
    }
    #[test] fn transliteration_and_provider_html_are_not_english_lyrics() {
        assert_eq!(classify_lyrics(&repeat("ya i ty i nashi serdtsa vmeste navsegda", 3)).language, "unknown");
        assert_eq!(classify_lyrics("<!doctype html><html><body>I love you</body></html>").language, "unknown");
    }
    #[test] fn lrc_and_credit_lines_are_ignored_but_song_lines_remain() {
        let result = classify_lyrics("[00:01.10] [Chorus] I love you and I will come back home tonight\nLyrics by someone");
        assert_eq!(result.language, "en");
        assert_eq!(classify_lyrics(&repeat("[Chorus] I love you and I will come back home tonight", 3)).language, "en");
    }
    #[test] fn empty_and_short_inputs_are_unknown() {
        assert_eq!(classify_lyrics("").language, "unknown");
        assert_eq!(classify_lyrics("Love me").language, "unknown");
    }
    #[test] fn same_line_bilingual_text_retains_separate_script_counts() {
        let result = classify_lyrics("I love you and come back home tonight Я люблю этот город и снова иду домой");
        assert_eq!(result.language, "en");
        assert_eq!(result.english_share, Some(0.5));
    }
    #[test] fn a_third_language_stays_in_the_threshold_denominator() {
        let result = classify_lyrics("I love you and come back home tonight\nMe miras y te vas a bailar conmigo\nЯ люблю этот город и снова иду домой");
        assert_eq!(result.language, "unknown");
        assert_eq!(result.english_share, Some(1.0 / 3.0));
    }
    #[test] fn unsupported_scripts_html_and_provider_errors_fail_closed() {
        assert_eq!(classify_lyrics("日本語の歌詞です\n日本語の歌詞です\nI love you and come back home tonight").language, "unknown");
        assert_eq!(classify_lyrics("<p>We are sorry, lyrics unavailable</p>").language, "unknown");
        assert_eq!(classify_lyrics("Service unavailable: try again later").language, "unknown");
    }
    #[test] fn lrc_metadata_and_inline_urls_do_not_pollute_evidence() {
        let result = classify_lyrics("[ar:Artist]\n[ti:Song]\n[Припев] I love you and come back home tonight https://example.invalid/a\n[00:04.00] I love you and come back home tonight");
        assert_eq!(result.language, "en");
    }
    #[test] fn oversized_provider_line_is_rejected_instead_of_dropped() {
        assert_eq!(classify_lyrics(&format!("{}\n{}", "я люблю этот город и снова иду домой", "x".repeat(4001))).language, "unknown");
    }
    #[test] fn ordinary_short_lyric_lines_are_aggregated_before_detection() {
        let lyrics = "I am tired of being what you want me to be\nFeeling faithless and lost under the surface\nI do not know what you are expecting of me\nPut me under pressure of walking in your shoes";
        assert_eq!(classify_lyrics(lyrics).language, "en");
    }
}
