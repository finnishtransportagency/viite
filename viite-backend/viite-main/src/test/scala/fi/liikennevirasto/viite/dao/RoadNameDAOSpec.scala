package fi.liikennevirasto.viite.dao

import fi.vaylavirasto.viite.dao.{RoadName, RoadNameDAO, RoadNameForRoadAddressBrowser, Sequences}
import fi.vaylavirasto.viite.model.{AddrMRange, AdministrativeClass, ArealRoadMaintainer, Discontinuity, RoadPart, Track}
import fi.vaylavirasto.viite.postgis.PostGISDatabaseScalikeJDBC.runWithRollback
import org.joda.time.DateTime
import org.scalatest.funsuite.AnyFunSuite
import org.scalatest.matchers.should.Matchers

class RoadNameDAOSpec extends AnyFunSuite with Matchers {

 val roadwayDAO = new RoadwayDAO

 test("Test when fetchRoadNamesForRoadAddressBrowser then return RoadNameForRoadAddressBrowser based on the query") {
   runWithRollback {
     val date = "2022-01-01"
     val roadNumber = 99
     val roadPartNumber = 1
     val olderDate = "1990-01-01"

     // create roadway
     roadwayDAO.create(
       Seq(
         Roadway(Sequences.nextRoadwayId, Sequences.nextRoadwayNumber, RoadPart(roadNumber, roadPartNumber), AdministrativeClass.State, Track.Combined, Discontinuity.EndOfRoad, AddrMRange(0L, 1000L), reversed=false, DateTime.parse(date), None, "test", Some("testRoad"), ArealRoadMaintainer.getEVK(1), validFrom = DateTime.parse(date), validTo = None)
       )
     )

     // create road name
     RoadNameDAO.create(
       Seq(
         RoadName(Sequences.nextRoadNameId, roadNumber, "testRoad", Some(DateTime.parse(date)), None, Some(DateTime.parse(date)), None, "test")
       )
     )

     // fetch with situation date the same as the roadways startDate
     val resForFetch1 = RoadNameDAO.fetchRoadNamesForRoadAddressBrowser(Some(date), Seq.empty, Some(roadNumber), None, None )

     println("Test when fetchRoadNamesForRoadAddressBrowser then return RoadNameForRoadAddressBrowser based on the query")
     println(s"FETCHED ROAD NAMES FOR ROAD ADDRESS BROWSER ::: ${resForFetch1.size}")
     resForFetch1.foreach(r => println(s"ROADNAME : ${r.roadName} :: ROADNUMBER : ${r.roadNumber} :: EVK : ${r.evk} :: ELY : ${r.ely} ::"))

     resForFetch1.size should be (1)
     resForFetch1.head shouldBe a [RoadNameForRoadAddressBrowser]
     resForFetch1.head.roadNumber should equal(roadNumber)

     // fetch with situation date older than the roadway of the road name
     val resForFetch2 = RoadNameDAO.fetchRoadNamesForRoadAddressBrowser(Some(olderDate), Seq.empty, Some(roadNumber), None, None)
     resForFetch2.size should be (0)
   }
 }

 test("Test fetchRoadNamesForRoadAddressBrowser when situation date is equal to the end date of the history road name and start date of the current road name, then return the current road name with the correct elinvoimakeskus number") {
   /**
     *                                               Elinvoimakeskus & Road name changes
     *                          TIME                 v
     * ------------------------------------------------------------->
     * 1990                                    2022-12-15
     *
     *                       old name
     *                       elinvoimakeskus 1           new name
     *                       history rw                  elinvoimakeskus 9
     *  -------------------------------------------->    new rw
     *                                               --------------->
     */


   runWithRollback {
     val rwHistoryStartDate = "1990-01-01"
     val rwHistoryEndDate = "2022-12-14"
     val rwCurrentStartDate = "2022-12-15"
     val roadNameStartAndEndDate = "2022-12-15"
     val validFrom = "2022-01-01"
     val roadNumber = 99
     val roadPartNumber = 1
     val roadwayNumber = Sequences.nextRoadwayNumber

     val roadMaintainer1 = ArealRoadMaintainer.apply("EVK1")
     val roadMaintainer9 = ArealRoadMaintainer.apply("EVK9")

     val situationDate = "2022-12-15"
     val situationDateDayBeforeChanges = "2022-12-14"

     // ely changes from 1 to 9
     val historyRoadway = Roadway(Sequences.nextRoadwayId, roadwayNumber, RoadPart(roadNumber, roadPartNumber), AdministrativeClass.State, Track.Combined, Discontinuity.EndOfRoad, AddrMRange(0L, 1000L), reversed=false, DateTime.parse(rwHistoryStartDate),Some(DateTime.parse(rwHistoryEndDate)), "test", Some("oldName"),roadMaintainer1, validFrom = DateTime.parse(validFrom), validTo = None)
     val currentRoadway = Roadway(Sequences.nextRoadwayId, roadwayNumber, RoadPart(roadNumber, roadPartNumber), AdministrativeClass.State, Track.Combined, Discontinuity.EndOfRoad, AddrMRange(0L, 1000L), reversed=false, DateTime.parse(rwCurrentStartDate), None, "test", Some("newName"),roadMaintainer9, validFrom = DateTime.parse(validFrom), validTo = None)

     // create roadways
     roadwayDAO.create(
       Seq(
         historyRoadway,
         currentRoadway
       )
     )

     // road name changes from oldName -> newName
     val historyRoadName =  RoadName(Sequences.nextRoadNameId, roadNumber, "oldName", Some(DateTime.parse(rwHistoryStartDate)), Some(DateTime.parse(roadNameStartAndEndDate)), Some(DateTime.parse(validFrom)), None, "test")
     val currentRoadName =  RoadName(Sequences.nextRoadNameId, roadNumber, "newName", Some(DateTime.parse(roadNameStartAndEndDate)), None, Some(DateTime.parse(validFrom)), None, "test")

     // create road names
     RoadNameDAO.create(
       Seq(
         historyRoadName,
         currentRoadName
       )
     )

     // result for situation date after changes
     val res = RoadNameDAO.fetchRoadNamesForRoadAddressBrowser(Some(situationDate), Seq.empty, Some(roadNumber), None, None)

     res.size should be (1)
     res.head shouldBe a [RoadNameForRoadAddressBrowser]
     res.head.evk should be (9)
     res.head.roadName should be ("newName")

     // result for history situation date
     val res2 = RoadNameDAO.fetchRoadNamesForRoadAddressBrowser(Some(situationDateDayBeforeChanges), Seq.empty, Some(roadNumber), None, None)
     res2.size should be (1)
     res2.head shouldBe a [RoadNameForRoadAddressBrowser]
     res2.head.evk should be (1)
     res2.head.roadName should be ("oldName")
   }
 }
}
