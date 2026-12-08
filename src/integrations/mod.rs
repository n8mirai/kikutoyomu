//! Optional third-party integrations quarantined from Sango's core engines
//! (Gemini AI context helper, episode synopses, Google/YouTube OAuth, Toggl Track).

pub mod agent;
pub mod oauth;
pub mod synopsis;
pub mod toggl;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_oauth_unix_clock_is_modern_and_monotonic() {
        let t1 = oauth::now_unix_secs();
        let t2 = oauth::now_unix_secs();
        assert!(t1 > 1_700_000_000, "Expected modern unix timestamp, got {}", t1);
        assert!(t2 >= t1, "Unix clock must be monotonic");
    }

    #[test]
    fn test_synopsis_builtin_and_offline_beats_never_panic() {
        let (title, summary) = synopsis::builtin_series_synopsis("steins-gate", "Ep 01");
        assert!(!title.is_empty() && !summary.is_empty());
        let cues: Vec<crate::subs::SubtitleCue> = (0..16)
            .map(|i| crate::subs::SubtitleCue {
                start: (i as f64) * 60.0 + 10.0,
                end: (i as f64) * 60.0 + 14.0,
                text: "タイムマシンと記憶の実験について話す".into(),
            })
            .collect();
        let beats = synopsis::build_offline_beats(&cues, None, None);
        for w in beats.windows(2) {
            assert!(w[1].start >= w[0].start, "Offline beats must be time-ordered");
        }
    }
}
