import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import {ScreenshotService} from 'resource:///org/gnome/shell/ui/screenshot.js';

export default class QuietScreenshots extends Extension {
    enable() {
        if (typeof ScreenshotService.prototype.ScreenshotAsync !== 'function')
            throw new Error('Unsupported GNOME screenshot service');
        this._injections = new InjectionManager();
        // GNOME 46 and 50 use this flag for both the shutter and the flash.
        // Keep the original invocation so sender checks and portal permissions still apply.
        this._injections.overrideMethod(ScreenshotService.prototype, 'ScreenshotAsync',
            original => function ([includeCursor, _flash, filename], invocation) {
                return original.call(this, [includeCursor, false, filename], invocation);
            });
    }

    disable() {
        this._injections?.clear();
        this._injections = null;
    }
}
