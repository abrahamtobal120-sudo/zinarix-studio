// The app CSS, cut by area from the old styles.css (Phase 16B). Each file declares its layer
// (reset, base or features); the order of the layers is set once, at the top of ui/tokens.css.
// Inside the features layer the order still matters as before, so keep these in this order.
import './00-reset.css';
import './01-base.css';
import './02-app.css';
import './03-layout.css';
import './04-editor.css';
import './05-terminal.css';
import './06-chat.css';
import './07-modals.css';
import './08-agent.css';
import './09-start.css';
import './10-browser.css';
import './11-security.css';
import './12-git.css';
import './13-settings.css';
import './14-chat-extras.css';
import './15-onboarding.css';
import './16-cloud.css';
import './17-polish.css';
import './18-mail.css';
import './19-whatsapp.css';
import './19-tools.css';
import './20-a11y.css';
import './21-side-panel.css';
import './22-security-tab.css';
import './23-error-boundary.css';
import './24-contrast.css';
import './25-color-vision.css';
import './26-targets.css';
// Rediseño de UI: the precision skin, in its own layer (refine) after features.
import './27-refine.css';
import './28-refine-panels.css';
// Outside every layer, on purpose: see the comment at the top of the file.
import './overrides.css';
