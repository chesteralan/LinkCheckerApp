// Runner for the IBM Equal Access engine (ace.js). Evaluated after ace.js; defines
// `window.__linkCheckerAce(policies)`, which checks the document against the given
// policy ids and resolves to a JSON string of the non-passing results, each with
// the WCAG success criteria and IBM toolkit level its rule maps to in those policies.
(function () {
  if (typeof ace === 'undefined' || window.__linkCheckerAce) return;

  window.__linkCheckerAce = function (policies) {
    var checker = new ace.Checker();

    // ruleId -> { wcag: ['1.1.1', ...], toolkitLevel: '1' | '2' | '3' | '' }
    var rules = {};
    checker.getGuidelines().forEach(function (guideline) {
      if (policies.indexOf(guideline.id) === -1) return;
      (guideline.checkpoints || []).forEach(function (cp) {
        (cp.rules || []).forEach(function (rule) {
          var info = rules[rule.id] || (rules[rule.id] = { wcag: [], toolkitLevel: '' });
          // Checkpoints are WCAG success criteria ("1.1.1") plus IBM's own "HTML" and "ARIA".
          if (/^\d+\.\d+\.\d+$/.test(cp.num || '') && info.wcag.indexOf(cp.num) === -1) info.wcag.push(cp.num);
          var tl = rule.toolkitLevel ? String(rule.toolkitLevel) : '';
          if (tl && (!info.toolkitLevel || tl < info.toolkitLevel)) info.toolkitLevel = tl;
        });
      });
    });

    return checker.check(document, policies).then(function (report) {
      var out = [];
      (report.results || []).forEach(function (r) {
        var level = r.value && r.value[0];
        var outcome = r.value && r.value[1];
        if (level !== 'VIOLATION' && level !== 'RECOMMENDATION') return;
        if (outcome === 'PASS') return;
        var info = rules[r.ruleId] || { wcag: [], toolkitLevel: '' };
        var help = null;
        try {
          help = checker.engine.getHelp(r.ruleId, r.reasonId) || null;
        } catch (e) {
          help = null;
        }
        out.push({
          ruleId: r.ruleId,
          level: level,
          outcome: outcome || '',
          toolkitLevel: info.toolkitLevel,
          wcag: info.wcag,
          message: r.message || '',
          snippet: r.snippet || '',
          xpath: (r.path && r.path.dom) || '',
          helpUrl: help,
        });
      });
      return JSON.stringify(out);
    });
  };
})();
