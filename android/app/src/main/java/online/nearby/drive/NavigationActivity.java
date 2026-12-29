package online.nearby.drive;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.google.android.gms.maps.GoogleMap;
import com.google.android.libraries.navigation.AudioGuidanceSettings;
import com.google.android.libraries.navigation.NavigationApi;
import com.google.android.libraries.navigation.Navigator;
import com.google.android.libraries.navigation.RoutingOptions;
import com.google.android.libraries.navigation.SupportNavigationFragment;
import com.google.android.libraries.navigation.Waypoint;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** One selection, one server reservation and at most one SDK destination.
 * The SDK owns the blue line, voice, traffic, reroutes and ETA for the entire drive. */
public final class NavigationActivity extends AppCompatActivity {
    private static final int MAP_ID = 0x00f031, REQUEST = 96;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private Navigator navigator;
    private GoogleMap map;
    private SupportNavigationFragment fragment;
    private LocationManager manager;
    private Location fix;
    private Waypoint destination;
    private Button action, back;
    private TextView info;
    private boolean started, visible, requested, ready, navigating, stopped;
    private String left;

    private final LocationListener gps = new LocationListener() {
        @Override public void onLocationChanged(Location next) {
            if (next.isFromMockProvider() || !next.hasAccuracy() || next.getAccuracy()<=0 || next.getAccuracy()>25) return;
            if (fix==null || next.getElapsedRealtimeNanos()>fix.getElapsedRealtimeNanos()) fix=next;
            updateGps();
        }
        @Override public void onProviderEnabled(String provider) {}
        @Override public void onProviderDisabled(String provider) { fix=null; updateGps(); }
        @Override public void onStatusChanged(String provider,int status,Bundle extras) {}
    };

    private boolean precise(){
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED || fix==null) return false;
        long age=SystemClock.elapsedRealtimeNanos()-fix.getElapsedRealtimeNanos();
        return age>=0 && age<10_000_000_000L;
    }
    private void updateGps(){
        if(stopped || navigating || (requested && !ready) || map==null) return;
        boolean good=precise();
        action.setEnabled(good);
        info.setText(!good ? "Waiting for precise GPS · ±25 m" :
            ready ? left : "One destination will use one request");
    }
    private void fail(String text){
        if(stopped || isFinishing() || isDestroyed()) return;
        stopped=true;
        info.setText(text);
        action.setVisibility(View.GONE);
        release();
    }
    private void release(){
        if(manager!=null) manager.removeUpdates(gps);
        if(navigator!=null){
            Navigator old=navigator;
            navigator=null;
            old.stopGuidance();
            old.clearDestinations();
            old.cleanup();
        }
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        io.shutdownNow();
        fix=null;
    }
    private void exit(){
        stopped=true;
        release();
        finish();
    }
    private int dp(int value){ return Math.round(value*getResources().getDisplayMetrics().density); }
    private Button button(String text,boolean primary){
        Button b=new Button(this);
        b.setAllCaps(false);
        b.setText(text);
        b.setTextSize(15);
        b.setTextColor(primary?Color.WHITE:0xff5636cc);
        GradientDrawable bg=new GradientDrawable();
        bg.setColor(primary?0xff5937d1:0xffecebff);
        bg.setCornerRadius(dp(16));
        b.setBackground(bg);
        return b;
    }
    private void layout(String title){
        LinearLayout root=new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(0xfff5f6ff);
        ViewCompat.setOnApplyWindowInsetsListener(root,(v,insets)->{
            androidx.core.graphics.Insets safe=insets.getInsets(WindowInsetsCompat.Type.systemBars()|WindowInsetsCompat.Type.displayCutout());
            v.setPadding(safe.left,safe.top,safe.right,safe.bottom);
            return insets;
        });
        TextView name=new TextView(this);
        name.setSingleLine(true);
        name.setEllipsize(android.text.TextUtils.TruncateAt.END);
        name.setText(title);
        name.setTextColor(0xff393562);
        name.setTextSize(17);
        name.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        name.setPadding(dp(16),dp(13),dp(16),dp(13));
        root.addView(name);
        FrameLayout frame=new FrameLayout(this);
        frame.setId(MAP_ID);
        root.addView(frame,new LinearLayout.LayoutParams(-1,0,1));
        info=new TextView(this);
        info.setText("Preparing Google navigation…");
        info.setTextColor(0xff45496e);
        info.setTextSize(14);
        info.setGravity(Gravity.CENTER);
        info.setPadding(dp(12),dp(9),dp(12),dp(4));
        info.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.addView(info);
        LinearLayout buttons=new LinearLayout(this);
        buttons.setPadding(dp(12),dp(6),dp(12),dp(12));
        back=button("Back",false);
        back.setOnClickListener(v->exit());
        buttons.addView(back,new LinearLayout.LayoutParams(0,dp(48),1));
        action=button("Get Google route",true);
        action.setEnabled(false);
        action.setOnClickListener(v->{
            if(!visible || stopped || !precise()){ updateGps(); return; }
            if(ready) follow(); else if(!requested) reserve();
        });
        LinearLayout.LayoutParams primary=new LinearLayout.LayoutParams(0,dp(48),2);
        primary.setMarginStart(dp(8));
        buttons.addView(action,primary);
        root.addView(buttons);
        setContentView(root);
        getOnBackPressedDispatcher().addCallback(this,new OnBackPressedCallback(true){
            public void handleOnBackPressed(){ exit(); }
        });
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if(!BuildConfig.GOOGLE_READY || saved!=null){ finish(); return; }
        double lat=getIntent().getDoubleExtra("lat",Double.NaN);
        double lon=getIntent().getDoubleExtra("lon",Double.NaN);
        String title=getIntent().getStringExtra("title");
        if(!(Math.abs(lat)<=85.05112878 && Math.abs(lon)<=180) || title==null || title.length()>100){finish();return;}
        layout(title);
        try{ destination=Waypoint.builder().setLatLng(lat,lon).setTitle(title).build(); }
        catch(Exception e){fail("Check the destination and try again.");return;}
        manager=getSystemService(LocationManager.class);
        if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED ||
            (Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)){
            requestPermissions(Build.VERSION.SDK_INT>=33?
                new String[]{Manifest.permission.ACCESS_COARSE_LOCATION,Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.POST_NOTIFICATIONS}:
                new String[]{Manifest.permission.ACCESS_COARSE_LOCATION,Manifest.permission.ACCESS_FINE_LOCATION}, REQUEST);
        } else initialize();
    }

    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        if(code==REQUEST && !stopped) initialize();
    }
    @SuppressLint("MissingPermission")
    private void initialize(){
        if(started || stopped || isFinishing())return;
        if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED){
            fail("Precise location permission is required.");return;
        }
        started=true;
        watchGps();
        if(stopped)return;
        NavigationApi.getNavigator(this,new NavigationApi.NavigatorListener(){
            @Override public void onError(int code){runOnUiThread(()->fail("Google navigation unavailable · "+code));}
            @Override public void onNavigatorReady(Navigator service){
                runOnUiThread(()->{
                    if(stopped || isFinishing() || isDestroyed() || getSupportFragmentManager().isStateSaved()){service.cleanup();return;}
                    navigator=service;
                    service.setTaskRemovedBehavior(Navigator.TaskRemovedBehavior.QUIT_SERVICE);
                    service.addArrivalListener(event->runOnUiThread(()->{
                        if(!stopped){back.setText("Done");fail("You have arrived");}
                    }));
                    fragment=SupportNavigationFragment.newInstance();
                    getSupportFragmentManager().beginTransaction().replace(MAP_ID,fragment).commitNow();
                    fragment.getMapAsync(google->{
                        if(stopped || isFinishing())return;
                        map=google;
                        map.setTrafficEnabled(true);
                        fragment.setNavigationUiEnabled(true);
                        fragment.setEtaCardEnabled(true);
                        fragment.setTripProgressBarEnabled(true);
                        updateGps();
                    });
                });
            }
        });
    }
    @SuppressLint("MissingPermission")
    private void watchGps(){
        if(!started || stopped || !visible || navigating || manager==null)return;
        try {
            if(!manager.isProviderEnabled(LocationManager.GPS_PROVIDER)){
                fail("Switch on phone GPS before starting."); return;
            }
            manager.requestLocationUpdates(LocationManager.GPS_PROVIDER,1500,0,gps);
        } catch (RuntimeException denied) { fail("Check your precise location permission."); }
    }
    private void reserve(){
        if(requested || stopped || map==null || navigator==null || !visible || !precise())return;
        requested=true;
        action.setEnabled(false);
        info.setText("Checking the shared allowance…");
        io.execute(()->{
            try {
                final Permit slot=PermitClient.reserve();
                runOnUiThread(()->requestRoute(slot));
            } catch(PermitClient.Limit e) {runOnUiThread(()->fail("Request limit reached. No new Google route."));}
            catch(Exception e){ runOnUiThread(()->fail("Could not confirm the free allowance. No Google route requested.")); }
        });
    }
    private void requestRoute(Permit slot){
        if(stopped || navigator==null || isFinishing() || isDestroyed())return;
        if(!slot.take(SystemClock.elapsedRealtime(),visible,precise())){
            fail("GPS or allowance expired. Return to the place to try again."); return;
        }
        left=slot.today+" left today · "+slot.remaining+" left this month";
        info.setText("Finding your driving route…");
        RoutingOptions options=new RoutingOptions();
        options.travelMode(RoutingOptions.TravelMode.DRIVING);
        try{
            navigator.setDestination(destination,options,route->runOnUiThread(()->{
                if(stopped || navigator==null || isFinishing())return;
                if(route==null || route.getRouteStatus()!=Navigator.RouteStatus.OK){
                    fail("Google could not find a route. No automatic retry.");return;
                }
                ready=true;
                fragment.showRouteOverview();
                action.setText("Follow me");
                updateGps();
            }));
        }catch(RuntimeException e){fail("Google could not start this route.");}
    }
    private void follow(){
        if(stopped || navigating || !ready || navigator==null)return;
        navigating=true;
        manager.removeUpdates(gps);
        fix=null;
        back.setText("End navigation");
        action.setVisibility(View.GONE);
        info.setVisibility(View.GONE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        navigator.setAudioGuidanceSettings(AudioGuidanceSettings.builder()
            .setGuidanceMode(AudioGuidanceSettings.GuidanceMode.VOICE_ALERTS_AND_GUIDANCE).build());
        map.followMyLocation(GoogleMap.CameraPerspective.TILTED);
        navigator.startGuidance();
    }
    @Override protected void onResume(){
        super.onResume();
        visible=true;
        watchGps();
    }
    @Override protected void onPause(){
        visible=false;
        if(manager!=null)manager.removeUpdates(gps);
        fix=null;
        if(action!=null)updateGps();
        super.onPause();
    }
    @Override protected void onDestroy(){stopped=true; release(); super.onDestroy();}
}
