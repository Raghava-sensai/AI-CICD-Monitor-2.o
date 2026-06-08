
let detailPollInterval = null;

function switchTab(name) {
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.getElementById('tab-' + name).classList.add('active');
  if (typeof event !== 'undefined' && event.target) {
    event.target.classList.add('active');
  }
}

function closeDetail() {
  if (detailPollInterval) { clearInterval(detailPollInterval); detailPollInterval = null; }
  document.getElementById('detail-view').style.display = 'none';
  document.getElementById('main-view').style.display = 'block';
  loadDeployments();
}

async function loadStats() {
  try {
    const [h, d, p, g] = await Promise.all([
      fetch('/api/monitor/health').then(r=>r.json()),
      fetch('/api/deployment/').then(r=>r.json()),
      fetch('/api/monitor/projects').then(r=>r.json()),
      fetch('/api/deployment/global').then(r=>r.json()),
    ]);
    document.getElementById('cpu').textContent   = h.cpu_percent   != null ? h.cpu_percent.toFixed(1)+'%'   : 'N/A';
    document.getElementById('mem').textContent   = h.memory_percent != null ? h.memory_percent.toFixed(1)+'%' : 'N/A';
    document.getElementById('disk').textContent  = h.disk_percent   != null ? h.disk_percent.toFixed(1)+'%'  : 'N/A';
    document.getElementById('proj-count').textContent = Array.isArray(p.projects)    ? p.projects.length    : 0;
    
    // Global metrics
    document.getElementById('dep-count').textContent  = g.total_deployments || 0;
    document.getElementById('success-rate').textContent  = (g.success_rate || 0) + '%';
    document.getElementById('mrt').textContent  = g.mean_recovery_time_s ? g.mean_recovery_time_s + 's' : '0s';
    document.getElementById('rollback-count').textContent  = g.total_rollbacks || 0;
  } catch(e) { console.error("Stats load failed", e); }
}

const API_URL = '/api';

// Initial load
loadStats();
loadDeployments();
loadTemplates();

setInterval(loadStats, 5000);
setInterval(loadDeployments, 5000);

async function loadTemplates() {
      try {
        const res = await fetch('/api/templates/');
        if (res.ok) {
          const data = await res.json();
          const container = document.getElementById('templates-container');
          container.innerHTML = Object.entries(data).map(([key, t]) => `
            <div style="background:var(--surface2);border:1px solid var(--border);border-radius:10px;overflow:hidden;">
              <div style="padding:12px 16px;background:rgba(255,255,255,0.03);border-bottom:1px solid var(--border);font-weight:600;display:flex;justify-content:space-between;align-items:center;">
                ${t.name}
                <button onclick="navigator.clipboard.writeText('${t.content.replace(/\n/g, '\\n')}')" style="background:var(--accent);color:white;border:none;border-radius:4px;padding:4px 10px;cursor:pointer;font-size:0.75rem;">Copy</button>
              </div>
              <pre style="padding:16px;margin:0;font-family:'JetBrains Mono',monospace;font-size:0.8rem;color:#00d4aa;white-space:pre-wrap;">${t.content}</pre>
            </div>
          `).join('');
        }
      } catch (e) {
        console.error("Failed to load templates", e);
      }
    }
async function triggerSimulator() {
  const scenario = document.getElementById("simScenario").value;
  try {
    const res = await fetch(`${API_URL}/simulator/deploy`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({ scenario })
    });
    if (res.ok) {
      const data = await res.json();
      switchTab('deployments');
      openDetail(data.deployment_id);
    } else {
      alert('Simulator trigger failed');
    }
  } catch(e) {
    console.error(e);
  }
}

async function loadDeployments() {
  try {
    const res = await fetch('/api/deployment/');
    const data = await res.json();
    const tbody = document.getElementById('dep-list');
    
    if(!data.deployments || data.deployments.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No deployments yet</td></tr>';
      return;
    }

    // Sort newest first
    data.deployments.sort((a,b) => new Date(b.created_at) - new Date(a.created_at));

    tbody.innerHTML = data.deployments.map(d => {
      let badge = '';
      if(d.status === 'success') badge = '<span class="status-badge s-pass">🟢 Healthy</span>';
      else if(d.status === 'failed') badge = '<span class="status-badge s-fail">🔴 Failed</span>';
      else if(d.status === 'rolled_back') badge = '<span class="status-badge s-roll">🔵 Rolled Back</span>';
      else if(d.status === 'recovery_required') badge = '<span class="status-badge s-recov">⚠ Recovery Required</span>';
      else badge = '<span class="status-badge s-run">🟡 ' + d.status.toUpperCase() + '</span>';

      const date = new Date(d.created_at).toLocaleString();
      return `<tr onclick="openDetail('${d.deployment_id}')">
        <td style="font-family:monospace">${d.deployment_id.substring(0,8)}</td>
        <td><strong>${d.repo}</strong></td>
        <td>${d.branch}</td>
        <td>${badge}</td>
        <td style="color:var(--muted)">${date}</td>
      </tr>`;
    }).join('');
  } catch(e) {
    console.error(e);
  }
}

async function openDetail(id) {
  document.getElementById('main-view').style.display = 'none';
  document.getElementById('detail-view').style.display = 'block';
  
  // Reset panels
  document.getElementById('alert-rollback').style.display = 'none';
  document.getElementById('rc-panel').style.display = 'none';
  document.getElementById('pipeline-viz').innerHTML = 'Loading...';
  document.getElementById('pipeline-tl').innerHTML = 'Loading...';
  document.getElementById('live-logs').textContent = '>_ Waiting for pipeline execution to start...';

  // Initial fetch
  await refreshDetail(id);
  
  // Clear any existing interval, start polling
  if (detailPollInterval) { clearInterval(detailPollInterval); }
  detailPollInterval = setInterval(() => { refreshDetail(id); }, 2000);
}

async function refreshDetail(id) {
  try {
    // Load meta
    const res1 = await fetch(`/api/deployment/${id}`);
    const dep = await res1.json();
    
    document.getElementById('d-meta').textContent = `${dep.repo} • ${dep.branch}`;
    document.getElementById('d-id').textContent = dep.deployment_id;

    if(dep.status === 'success') {
      document.getElementById('d-status-badge').innerHTML = '<span class="status-badge s-pass">🟢 Deployment Healthy</span>';
    } else if (dep.status === 'warning') {
      document.getElementById('d-status-badge').innerHTML = '<span class="status-badge s-warn" style="background:rgba(235,163,54,0.1);color:var(--warn)">🟡 Deployed with Warnings</span>';
    } else if (dep.status === 'failed') {
      document.getElementById('d-status-badge').innerHTML = '<span class="status-badge s-fail">🔴 Deployment Failed</span>';
    } else if (dep.status === 'rolled_back') {
      document.getElementById('d-status-badge').innerHTML = '<span class="status-badge s-roll">🔵 Rolled Back</span>';
      document.getElementById('alert-rollback').style.display = 'flex';
      document.getElementById('d-restored-id').textContent = dep.previous_deployment || 'unknown';
    } else if (dep.status === 'recovery_required') {
      document.getElementById('d-status-badge').innerHTML = '<span class="status-badge s-recov">⚠ Manual Recovery Required</span>';
    } else {
      document.getElementById('d-status-badge').innerHTML = `<span class="status-badge s-run">🟡 ${dep.status.toUpperCase()}</span>`;
    }

    // Load pipeline stages with cache-buster
    const res2 = await fetch(`/api/deployment/${id}/pipeline?t=${Date.now()}`);
    const pipe = await res2.json();
    
    if (pipe.stages && pipe.stages.length > 0) {
      renderVisualPipeline(pipe.stages);
      renderTimeline(pipe.stages, dep.created_at);
    } else {
      document.getElementById('pipeline-viz').innerHTML = '<span style="color:var(--muted)">No stages recorded yet.</span>';
      document.getElementById('pipeline-tl').innerHTML = '<span style="color:var(--muted)">No events.</span>';
    }

    // Comparison with previous
    if (dep.previous_deployment) {
      try {
        const resPrev = await fetch(`/api/deployment/${dep.previous_deployment}/pipeline?t=${Date.now()}`);
        const pipePrev = await resPrev.json();
        renderComparison(pipe.stages, pipePrev.stages);
      } catch(e) {
        document.getElementById('compare-viz').innerHTML = '<span style="color:var(--muted)">Could not load previous deployment data.</span>';
      }
    } else {
      document.getElementById('compare-viz').innerHTML = '<span style="color:var(--muted)">No previous deployment to compare against.</span>';
    }

    // Live logs fetch with cache-buster
    const logRes = await fetch(`/api/deployment/${id}/log?t=${Date.now()}`);
    const logData = await logRes.json();
    if (logData.log && logData.log !== '(no log file yet)') {
       const pre = document.getElementById('live-logs');
       const container = document.getElementById('live-logs-container');
       
       // Calculate if we should auto-scroll
       const isScrolledToBottom = container.scrollHeight - container.clientHeight <= container.scrollTop + 20;
       
       // Format log to look more like a terminal
       let formattedLog = logData.log.trim();
       pre.textContent = formattedLog;
       
       // Auto scroll down if user was already at the bottom
       if (isScrolledToBottom) {
          container.scrollTop = container.scrollHeight;
       }
    }

    // If failed or warning, load Root Cause (Analysis)
    if (dep.status === 'failed' || dep.status === 'warning' || dep.status === 'rolled_back') {
      document.getElementById('rc-panel').style.display = 'block';
      document.getElementById('rc-where').textContent = dep.failed_stage ? `Stage: ${dep.failed_stage}` : 'Unknown location';
      
      try {
        const res3 = await fetch(`/api/deployment/${id}/analysis?t=${Date.now()}`);
        if (res3.ok) {
          const analysis = await res3.json();
          
          if (analysis.health_score !== undefined) {
             document.getElementById('d-score').textContent = `Deployment Score: ${analysis.health_score}/100`;
          }

          const rcTitleObj = document.getElementById('rc-title-text');
          const rcSeverityObj = document.getElementById('rc-severity');
          
          if (analysis.severity === "WARNING") {
             rcTitleObj.textContent = "Deployment completed with warnings";
             rcSeverityObj.textContent = "🟡 Warning";
             rcSeverityObj.style.color = "var(--warn)";
             rcSeverityObj.style.background = "rgba(235, 163, 54, 0.1)";
          } else {
             rcTitleObj.textContent = "Deployment Failed";
             rcSeverityObj.textContent = "🔴 Critical Error";
             rcSeverityObj.style.color = "var(--danger)";
             rcSeverityObj.style.background = "rgba(231, 76, 60, 0.1)";
          }

      if (analysis && analysis.errors && analysis.errors.length > 0) {
         const err = analysis.errors[0];
         document.getElementById('rc-what').textContent = err.description || err.error_id;
         document.getElementById('rc-why').textContent = err.recommendation || 'No recommendation available.';
      } else {
         document.getElementById('rc-what').textContent = dep.root_cause || dep.error_message || dep.error || 'Unknown Error';
         document.getElementById('rc-why').textContent = dep.recommendation || 'No specific recommendation available.';
      }

      // Load tech details (raw errors)
      if (dep.technical_details) {
        document.getElementById('tech-body').textContent = dep.technical_details;
      } else if (pipe && pipe.error_summary && pipe.error_summary.length > 0) {
        const errs = pipe.error_summary.map(e => `[${e.stage}]\n${e.snippet}`).join('\n\n');
        document.getElementById('tech-body').textContent = errs;
      } else {
        document.getElementById('tech-body').textContent = 'No technical stack trace available.';
      }
    }

  } catch(e) {
    console.error(e);
  }
}

function renderVisualPipeline(stages) {
  const viz = document.getElementById('pipeline-viz');
  viz.innerHTML = stages.map(s => {
    let icon = '⚫', icClass = 'ic-skip', durText = s.duration ? `(${s.duration}s)` : '';
    let label = 'Unknown';
    
    if (s.status === 'success') { icon = '✓'; icClass = 'ic-pass'; label = 'Passed'; }
    else if (s.status === 'failed') { icon = '✗'; icClass = 'ic-fail'; label = 'Failed'; }
    else if (s.status === 'warning') { icon = '⚠'; icClass = 'ic-warn'; label = 'Soft Fail'; }
    else if (s.status === 'skipped') { icon = '⏭'; icClass = 'ic-skip'; label = 'Skipped'; }
    
    return `<div class="stage-card">
      <div class="st-icon ${icClass}">${icon}</div>
      <div class="st-info">
        <div class="st-name">${s.stage} <span style="font-weight:normal;color:var(--muted)">${label}</span></div>
        <div class="st-dur">${durText}</div>
      </div>
    </div>`;
  }).join('');
}

function renderTimeline(stages, startIso) {
  const tl = document.getElementById('pipeline-tl');
  let html = `<div class="tl-event"><div class="tl-time">${fmtTime(startIso)}</div><div class="tl-desc">Deployment Started</div></div>`;
  
  stages.forEach(s => {
    if(!s.ended_at) return;
    let badge = '';
    if(s.status === 'success') badge = '<span style="background:rgba(0,212,170,.15);color:var(--status-pass)">Passed</span>';
    else if(s.status === 'failed') badge = '<span style="background:rgba(255,107,107,.15);color:var(--status-fail)">Failed</span>';
    else badge = '<span style="background:rgba(255,169,77,.15);color:var(--status-run)">Warning</span>';

    html += `<div class="tl-event"><div class="tl-time">${fmtTime(s.ended_at)}</div><div class="tl-desc">${s.stage} ${badge}</div></div>`;
  });
  tl.innerHTML = html;
}

function renderComparison(curr, prev) {
  if (!curr || !prev) return;
  const viz = document.getElementById('compare-viz');
  
  let html = '';
  curr.forEach(c => {
    if (!c.duration) return;
    const p = prev.find(x => x.stage === c.stage);
    if (!p || !p.duration) return;
    
    const diff = c.duration - p.duration;
    const isFaster = diff < 0;
    const diffText = diff === 0 ? 'Same' : (isFaster ? `${Math.abs(diff).toFixed(1)}s faster` : `${Math.abs(diff).toFixed(1)}s slower`);
    const diffColor = diff === 0 ? 'var(--muted)' : (isFaster ? 'var(--status-pass)' : 'var(--status-run)');
    
    html += `<div style="background:var(--surface2);padding:12px;border:1px solid var(--border);border-radius:8px">
      <div style="color:var(--muted);font-size:0.75rem;margin-bottom:6px">${c.stage}</div>
      <div style="display:flex;justify-content:space-between;margin-bottom:4px">
        <span>Current:</span><strong>${c.duration}s</strong>
      </div>
      <div style="display:flex;justify-content:space-between;margin-bottom:4px;color:var(--muted)">
        <span>Previous:</span><span>${p.duration}s</span>
      </div>
      <div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--border);color:${diffColor};font-weight:600;font-size:0.75rem">
        ${isFaster ? '▼' : (diff===0?'-':'▲')} ${diffText}
      </div>
    </div>`;
  });
  
  viz.innerHTML = html || '<span style="color:var(--muted)">No matching stages with duration to compare.</span>';
}

function fmtTime(iso) {
  if(!iso) return '--:--:--';
  const d = new Date(iso);
  return d.toLocaleTimeString('en-US', {hour12:false});
}

function toggleTech() {
  const c = document.getElementById('tech-details-container');
  const a = document.getElementById('tech-arrow');
  c.classList.toggle('open');
  a.textContent = c.classList.contains('open') ? '▲' : '▼';
}

async function uploadProject() {
    const file = document.getElementById("zipFile").files[0];
    if (!file) { alert("Please choose a ZIP file."); return; }
    const out = document.getElementById("upload-result");
    out.textContent = "Uploading project...";
    const formData = new FormData();
    formData.append("file", file);
    formData.append("name", file.name);
    
    let token = localStorage.getItem("githubToken") || "";
    const headers = {};
    if (token) headers["X-GitHub-Token"] = token;

    try {
        const res = await fetch("/api/deployment/upload", { 
            method: "POST", 
            headers: headers,
            body: formData 
        });
        if (!res.ok) {
            const text = await res.text();
            try {
                const errData = JSON.parse(text);
                throw new Error(errData.error || "Unknown error");
            } catch (e) {
                if (res.status === 404) throw new Error("Endpoint not found. Did you restart the Python backend after adding the new route?");
                throw new Error(`Server error ${res.status}: ${text.substring(0, 40)}...`);
            }
        }
        const data = await res.json();
        out.textContent = JSON.stringify(data, null, 2);
        if (data.deployment_id) {
           setTimeout(() => { openDetail(data.deployment_id); }, 1500);
        }
    } catch (err) {
        out.textContent = "Upload failed: " + err.message;
    }
}

async function deployGithub() {
    const url = document.getElementById("githubUrl").value;
    const branch = document.getElementById("githubBranch").value || "main";
    const token = document.getElementById("githubToken").value;
    
    if (!url) { alert("Please enter a GitHub URL."); return; }
    
    if (document.getElementById("saveToken").checked && token) {
        localStorage.setItem("githubToken", token);
    } else {
        localStorage.removeItem("githubToken");
    }

    const out = document.getElementById("github-result");
    out.textContent = "Triggering deployment...";

    try {
        const res = await fetch("/api/deployment/github", { 
            method: "POST", 
            headers: { 
                "Content-Type": "application/json",
                "X-GitHub-Token": token
            },
            body: JSON.stringify({ repo_url: url, branch: branch })
        });
        
        if (!res.ok) {
            const text = await res.text();
            try {
                const errData = JSON.parse(text);
                throw new Error(errData.error || "Unknown error");
            } catch (e) {
                if (res.status === 404) throw new Error("Endpoint not found. You need to restart the Python backend server for the new route to take effect.");
                throw new Error(`Server error ${res.status}: ${text.substring(0, 40)}...`);
            }
        }
        
        const data = await res.json();
        out.textContent = JSON.stringify(data, null, 2);
        if (data.result && data.result.deployment_id) {
           setTimeout(() => { openDetail(data.result.deployment_id); }, 1500);
        }
    } catch (err) {
        out.textContent = "Deployment failed: " + err.message;
    }
}

// Initial load
loadDeployments();
// Auto refresh deployments list every 5s if on main view
setInterval(() => {
  if(document.getElementById('main-view').style.display !== 'none') {
    loadDeployments();
  }
}, 5000);

document.addEventListener("DOMContentLoaded", () => {
    const savedToken = localStorage.getItem("githubToken");
    if (savedToken && document.getElementById("githubToken")) {
        document.getElementById("githubToken").value = savedToken;
    }
});
