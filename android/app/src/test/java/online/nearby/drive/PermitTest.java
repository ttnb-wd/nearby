package online.nearby.drive;
import org.junit.Test;
import static org.junit.Assert.*;

public class PermitTest {
    @Test public void lastSlotUsableExactlyOnce(){
        Permit last = new Permit(500,0,0);
        assertTrue(last.take(501,true,true));
        assertFalse(last.take(502,true,true));
    }
    @Test public void staleFutureOrOutOfBoundsReceiptsBlocked(){
        assertFalse(new Permit(500,999,31).take(15500,true,true));
        assertFalse(new Permit(501,999,31).take(500,true,true));
        for (int[] invalid : new int[][]{{1000,31},{999,32},{0,1},{-1,0},{999,-1}})
            assertFalse(new Permit(100,invalid[0],invalid[1]).take(101,true,true));
    }
    @Test public void hiddenOrImpreciseConsumesWithoutStarting(){
        Permit slot = new Permit(1,999,31);
        assertFalse(slot.take(2,false,true));
        assertFalse(slot.take(3,true,true));
        assertFalse(new Permit(1,999,31).take(2,true,false));
    }
}
