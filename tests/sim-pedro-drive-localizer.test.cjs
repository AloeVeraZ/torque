'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const Pedro=require('../ui/sim-pedro.js'),F=require('../ui/sim-ftc.js'),P=require('../ui/sim-planner.js');
const jars=require('../tools/simulation/fetch-pedro.cjs').cached(),runtime=path.join(__dirname,'../sim-runtime');
const classes=path.join(runtime,'driver/classes'),gson=path.join(runtime,'driver/gson.jar');
const bin=name=>path.join(runtime,'java/bin',name+(process.platform==='win32'?'.exe':''));
const skip=![classes,gson,bin('java'),bin('javac')].every(f=>fs.existsSync(f))?'build the virtual hub first':!jars?'cache Pedro 3.0.2 first':false;
const robot={drivetrain:'mecanum',length:17,width:17,driveRpm:500};
const hardware={...F.hardware(robot,'encoders'),imuScale:-1};
const driveCalibration={source:'measured',forwardInchesPerTick:.01234567,strafeInchesPerTick:.02,motors:Object.fromEntries(
  Object.entries(hardware.drive.motors).map(([key,w])=>[key,{name:w.name,sign:w.mount}]))};
const tuning={maxForward:86.6,maxStrafe:69.3,forwardDeceleration:83.8,strafeDeceleration:68.9,linearBrakeForward:.0941,linearBrakeStrafe:.0403,quadraticBrakeForward:.00176,quadraticBrakeStrafe:.00237,headingBrakeLinear:.0601,headingBrakeQuadratic:.00486,headingP:3.95,translationalP:.304,translationalSmall:.101};
const pp=F.hardware(robot,'fused');
const customPinpoint={...pp,pinpointMount:{...pp.pinpointMount,customResolution:true,ticksPerMm:18.625}};

test('Pedro route exports the drive localizer only for matched encoder roles and two measured axes',()=>{
  const start={x:24,y:24,heading:90},layout={name:'Pedro drive',field:'empty',width:144,height:144,start,zones:[]};
  const route=P.plan({start,zones:[],pins:[{x:24,y:60}],style:'sharp',clearance:2},{front:8.5,rear:8.5,half:8.5});
  const out=Pedro.files({route,layout,hardware,tuning,driveCalibration}),starter='org/firstinspires/ftc/teamcode/pedro/DeckStarterConstants.java';
  assert.match(out.files[starter],/public static Localizer localizer\(HardwareMap h\)/);
  assert.match(out.files[starter],/new Follower\(localizer\(h\), new Mecanum/);
  assert.match(out.checklist.find(item=>item.label==='Pedro setup').detail,/measured forward and strafe scales/);
  assert.equal(Object.keys(out.files).some(f=>f.endsWith('/Constants.java')),false);
  for(const invalid of [null,{...driveCalibration,source:'simulation'},{...driveCalibration,strafeInchesPerTick:0},
    {...driveCalibration,motors:{...driveCalibration.motors,frontLeft:null}},
    {...driveCalibration,motors:{...driveCalibration.motors,frontLeft:driveCalibration.motors.backLeft}}]){
    const result=Pedro.files({route,layout,hardware,tuning,driveCalibration:invalid});
    assert.equal(result.starter,false);
  }
  assert.match(Pedro.starterNeeds({...hardware,pods:[{name:hardware.drive.motors.frontLeft.name}]},driveCalibration),/four working drive encoders/);
  const custom=Pedro.starterConstants({hardware:customPinpoint,tuning});
  assert.match(custom,/c\.encoderResolutionUnit\.set\(DistanceUnit\.MM\);/);
  assert.match(custom,/c\.ticksPerUnit\.set\(java\.util\.OptionalDouble\.of\(18\.625\)\);/);
  assert.doesNotMatch(custom,/c\.podType\.set/);
});

test('generated Java localizer runs against Pedro 3.0.2 and virtual Control Hub inputs',{skip},()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-pedro-drive-'));
  try{
    const cp=[classes,gson,...jars].join(path.delimiter),starter=path.join(dir,'DeckStarterConstants.java'),pinpoint=path.join(dir,'CustomPinpoint.java'),probe=path.join(dir,'DriveLocalizerProbe.java');
    fs.writeFileSync(starter,Pedro.starterConstants({hardware,tuning,driveCalibration}));
    fs.writeFileSync(pinpoint,Pedro.starterConstants({hardware:customPinpoint,tuning,className:'CustomPinpoint'}));
    fs.writeFileSync(probe,`package deck.sim.hub;
import com.pedropathing.localization.Localizer;
import com.pedropathing.math.Pose;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.DcMotorSimple.Direction;
import org.firstinspires.ftc.teamcode.pedro.DeckStarterConstants;

public final class DriveLocalizerProbe {
    private static void close(double actual, double expected) {
        if (!(Math.abs(actual - expected) < 1e-8)) throw new AssertionError(actual + " != " + expected);
    }

    public static void main(String[] args) {
        HardwareMap map = new HardwareMap() {};
        SimMotor fl = new SimMotor(0, -1), fr = new SimMotor(1, 1), bl = new SimMotor(2, -1), br = new SimMotor(3, 1);
        map.put("front_left", fl); map.put("front_right", fr); map.put("back_left", bl); map.put("back_right", br);
        SimSensors.Imu imu = new SimSensors.Imu();
        map.put("imu", imu);
        imu.heading = Math.toRadians(-179);
        Localizer loc = DeckStarterConstants.localizer(map);
        fl.setDirection(Direction.REVERSE); bl.setDirection(Direction.REVERSE);
        loc.setPose(new Pose(24, 36, Math.PI / 2));
        fl.advance(400, .05); fr.advance(400, .05); bl.advance(400, .05); br.advance(400, .05);
        loc.update();
        close(loc.pose().x(), 24);
        close(loc.pose().y(), 36 + 400 * .01234567);
        close(loc.velocity().vx, 0);
        if (!(loc.velocity().vy > 0)) throw new AssertionError("forward at 90 degrees should increase field Y");
        fl.advance(-100, .05); fr.advance(100, .05); bl.advance(100, .05); br.advance(-100, .05);
        loc.update();
        close(loc.pose().x(), 22);
        close(loc.pose().y(), 36 + 400 * .01234567);
        close(loc.velocity().vy, 0);
        if (!(loc.velocity().vx < 0)) throw new AssertionError("left at 90 degrees should decrease field X");
        fl.advance(-100, .05); fr.advance(100, .05); bl.advance(-100, .05); br.advance(100, .05);
        imu.heading = Math.toRadians(179);
        loc.update();
        close(loc.pose().x(), 22);
        close(loc.pose().y(), 36 + 400 * .01234567);
        close(loc.pose().heading(), Math.toRadians(92));
        if (!(loc.velocity().omega > 0)) throw new AssertionError("the signed IMU turn should be counterclockwise");
        for (int i = 1; i <= 4; i++) {
            imu.heading = Math.toRadians(179 - i * 90);
            loc.update();
        }
        close(loc.pose().heading(), Math.toRadians(92));
        close((double) loc.debug().get("totalHeading"), Math.toRadians(452));
        // Encoder and IMU motion since the previous reading is discarded when the pose is reset.
        fl.advance(100, .05); fr.advance(100, .05); bl.advance(100, .05); br.advance(100, .05);
        imu.heading += .1;
        loc.setPose(new Pose(9, 8, Math.PI));
        loc.update();
        close(loc.pose().x(), 9); close(loc.pose().y(), 8); close(loc.pose().heading(), Math.PI);
        close(loc.velocity().vx, 0); close(loc.velocity().vy, 0); close(loc.velocity().omega, 0);
        loc.reset(); loc.update();
        close(loc.pose().x(), 0); close(loc.pose().y(), 0); close(loc.pose().heading(), 0);
        close((double) loc.debug().get("totalHeading"), 0);
        fl.advance(100, .05); fr.advance(100, .05); bl.advance(100, .05); br.advance(100, .05);
        imu.heading -= Math.PI / 2;
        loc.update();
        double arcProjection = 2 * 100 * .01234567 / Math.PI;
        close(loc.pose().x(), arcProjection);
        close(loc.pose().y(), arcProjection);
        close(loc.pose().heading(), Math.PI / 2);
    }
}
`);
    execFileSync(bin('javac'),['--release','8','-cp',cp,'-d',dir,starter,pinpoint,probe],{stdio:'pipe'});
    execFileSync(bin('java'),['-cp',[dir,cp].join(path.delimiter),'deck.sim.hub.DriveLocalizerProbe'],{stdio:'pipe'});
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
