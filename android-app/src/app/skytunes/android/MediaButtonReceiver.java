package app.skytunes.android;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.view.KeyEvent;

public class MediaButtonReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !Intent.ACTION_MEDIA_BUTTON.equals(intent.getAction())) {
            return;
        }
        KeyEvent event = intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
        if (event == null || event.getAction() != KeyEvent.ACTION_DOWN) {
            return;
        }

        String serviceAction = null;
        int keyCode = event.getKeyCode();
        if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY) {
            serviceAction = PlaybackService.ACTION_PLAY;
        } else if (keyCode == KeyEvent.KEYCODE_MEDIA_PAUSE) {
            serviceAction = PlaybackService.ACTION_PAUSE;
        } else if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || keyCode == KeyEvent.KEYCODE_HEADSETHOOK) {
            serviceAction = PlaybackService.ACTION_TOGGLE_PLAY;
        } else if (keyCode == KeyEvent.KEYCODE_MEDIA_NEXT) {
            serviceAction = PlaybackService.ACTION_NEXT;
        } else if (keyCode == KeyEvent.KEYCODE_MEDIA_PREVIOUS) {
            serviceAction = PlaybackService.ACTION_PREV;
        } else if (keyCode == KeyEvent.KEYCODE_MEDIA_STOP) {
            serviceAction = PlaybackService.ACTION_PAUSE;
        }

        if (serviceAction != null) {
            Intent svc = new Intent(context, PlaybackService.class);
            svc.setAction(serviceAction);
            SkytunesApp.startForegroundCompat(context, svc);
        }
    }
}
