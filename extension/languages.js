// Language list shared by the content script and the settings popup.
// Codes are Google Translate language codes.
var SF_LANGUAGES = [
  ["en", "English"], ["es", "Spanish"], ["fr", "French"], ["de", "German"],
  ["it", "Italian"], ["pt", "Portuguese"], ["ca", "Catalan"], ["eu", "Basque"],
  ["gl", "Galician"], ["nl", "Dutch"], ["pl", "Polish"], ["ro", "Romanian"],
  ["ru", "Russian"], ["uk", "Ukrainian"], ["tr", "Turkish"], ["ar", "Arabic"],
  ["he", "Hebrew"], ["fa", "Persian"], ["hi", "Hindi"], ["ur", "Urdu"],
  ["bn", "Bengali"], ["zh-CN", "Chinese (Simplified)"], ["zh-TW", "Chinese (Traditional)"],
  ["ja", "Japanese"], ["ko", "Korean"], ["vi", "Vietnamese"], ["th", "Thai"],
  ["id", "Indonesian"], ["ms", "Malay"], ["tl", "Filipino"], ["sv", "Swedish"],
  ["no", "Norwegian"], ["da", "Danish"], ["fi", "Finnish"], ["cs", "Czech"],
  ["sk", "Slovak"], ["hu", "Hungarian"], ["el", "Greek"], ["bg", "Bulgarian"],
  ["hr", "Croatian"], ["sr", "Serbian"], ["sw", "Swahili"]
];

function sfLanguageName(code) {
  if (!code) return "";
  var c = String(code).toLowerCase();
  for (var i = 0; i < SF_LANGUAGES.length; i++) {
    if (SF_LANGUAGES[i][0].toLowerCase() === c) return SF_LANGUAGES[i][1];
  }
  var base = c.split("-")[0];
  for (var j = 0; j < SF_LANGUAGES.length; j++) {
    if (SF_LANGUAGES[j][0].split("-")[0] === base) return SF_LANGUAGES[j][1];
  }
  return String(code).toUpperCase();
}

// Same language, ignoring the regional variant (es-ES == es). Chinese variants stay distinct.
function sfSameLanguage(a, b) {
  if (!a || !b) return false;
  var x = String(a).toLowerCase(), y = String(b).toLowerCase();
  if (x === y) return true;
  if (x.indexOf("zh") === 0 || y.indexOf("zh") === 0) return false;
  return x.split("-")[0] === y.split("-")[0];
}
